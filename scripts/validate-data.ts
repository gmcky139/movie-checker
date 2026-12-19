import { access, readFile } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { createDateRange, isValidDateString } from "../src/domain/date";
import type { DataMode, DataSourceStatus, Movie, Screening, Theater } from "../src/domain/types";

type ValidationOptions = {
  now?: Date;
  publicRoot?: string;
  checkPosters?: boolean;
};

const ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const TIME_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const REAL_PROVIDER_THEATER_IDS = new Map([
  ["cinema109-nagoya", "cinema109-nagoya"],
  ["midland-square", "midland-square-cinema"],
  ["aeon-tokoname", "aeon-cinema-tokoname"],
]);
const REAL_PROVIDER_IDS = new Set(REAL_PROVIDER_THEATER_IDS.keys());
const REAL_THEATER_IDS = new Set([
  "cinema109-nagoya",
  "midland-square-cinema",
  "aeon-cinema-tokoname",
]);
const REAL_HOSTS = new Set([
  "cinema.109cinemas.net",
  "109cinemas.net",
  "ticket.midlandcinema.jp",
  "www.midland-sq-cinema.jp",
  "midland-sq-cinema.jp",
  "theater.aeoncinema.com",
  "www.aeoncinema.com",
  "aeoncinema.com",
]);
const TMDB_IMAGE_HOST = "image.tmdb.org";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isHttpsUrl(value: unknown): value is string {
  if (!isNonEmptyString(value)) return false;
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

function isAllowedRealUrl(value: unknown): value is string {
  if (!isHttpsUrl(value)) return false;
  const url = new URL(value);
  return (
    url.username === "" &&
    url.password === "" &&
    REAL_HOSTS.has(url.hostname) &&
    (url.port === "" || url.port === "443")
  );
}

function isAllowedTmdbImageUrl(value: unknown): value is string {
  if (!isHttpsUrl(value)) return false;
  const url = new URL(value);
  return (
    url.username === "" &&
    url.password === "" &&
    url.hostname === TMDB_IMAGE_HOST &&
    (url.port === "" || url.port === "443") &&
    /^\/t\/p\/(?:w\d+|original)\/[A-Za-z0-9._-]+\.(?:jpg|jpeg|png|webp)$/u.test(url.pathname)
  );
}

function validateMovie(
  value: unknown,
  index: number,
  mode: DataMode,
  errors: string[],
  checkPosterMetadata: boolean,
): value is Movie {
  const label = `movies[${index}]`;
  if (!isRecord(value)) {
    errors.push(`${label} must be an object`);
    return false;
  }
  let valid = true;
  if (!isNonEmptyString(value.id) || !ID_PATTERN.test(value.id)) {
    errors.push(`${label}.id is invalid`);
    valid = false;
  }
  if (!isNonEmptyString(value.title)) {
    errors.push(`${label}.title is required`);
    valid = false;
  }
  if (
    value.aliases !== undefined &&
    (!Array.isArray(value.aliases) ||
      !value.aliases.every(
        (alias) =>
          isRecord(alias) &&
          isNonEmptyString(alias.id) &&
          ID_PATTERN.test(alias.id) &&
          isNonEmptyString(alias.title),
      ))
  ) {
    errors.push(`${label}.aliases is invalid`);
    valid = false;
  }
  if (
    (mode === "sample" && !isNonEmptyString(value.synopsis)) ||
    (value.synopsis !== undefined && !isNonEmptyString(value.synopsis))
  ) {
    errors.push(`${label}.synopsis is invalid`);
    valid = false;
  }
  if (
    (mode === "sample" && !Number.isInteger(value.durationMinutes)) ||
    (value.durationMinutes !== undefined &&
      (!Number.isInteger(value.durationMinutes) || Number(value.durationMinutes) < 1))
  ) {
    errors.push(`${label}.durationMinutes must be a positive integer`);
    valid = false;
  }
  if (
    (mode === "sample" && !isNonEmptyString(value.releaseDate)) ||
    (value.releaseDate !== undefined &&
      (!isNonEmptyString(value.releaseDate) || !isValidDateString(value.releaseDate)))
  ) {
    errors.push(`${label}.releaseDate is invalid`);
    valid = false;
  }
  if (
    !Array.isArray(value.genres) ||
    (mode === "sample" && value.genres.length === 0) ||
    !value.genres.every(isNonEmptyString)
  ) {
    errors.push(`${label}.genres must contain values`);
    valid = false;
  }
  if (!isNonEmptyString(value.posterPath)) {
    errors.push(`${label}.posterPath is required`);
    valid = false;
  }
  const posterSources = new Set(["tmdb", "local"]);
  const matchStatuses = new Set(["matched", "unmatched", "not-applicable"]);
  if (value.posterSource !== undefined && !posterSources.has(String(value.posterSource))) {
    errors.push(`${label}.posterSource is invalid`);
    valid = false;
  }
  if (
    value.posterMatchStatus !== undefined &&
    !matchStatuses.has(String(value.posterMatchStatus))
  ) {
    errors.push(`${label}.posterMatchStatus is invalid`);
    valid = false;
  }
  if (
    value.tmdbId !== undefined &&
    (!Number.isSafeInteger(value.tmdbId) || Number(value.tmdbId) < 1)
  ) {
    errors.push(`${label}.tmdbId is invalid`);
    valid = false;
  }
  if (mode === "real" && checkPosterMetadata) {
    if (
      value.synopsis !== undefined &&
      (value.posterSource !== "tmdb" || value.posterMatchStatus !== "matched")
    ) {
      errors.push(`${label}.synopsis requires a matched TMDB movie`);
      valid = false;
    }
    if (value.posterSource === "tmdb" && value.posterMatchStatus === "matched") {
      if (!Number.isSafeInteger(value.tmdbId) || !isAllowedTmdbImageUrl(value.posterPath)) {
        errors.push(`${label} has invalid matched TMDB poster metadata`);
        valid = false;
      }
    } else if (
      value.posterSource !== "local" ||
      (value.posterMatchStatus !== "unmatched" && value.posterMatchStatus !== "not-applicable") ||
      value.posterPath !== "images/posters/placeholder.svg" ||
      value.tmdbId !== undefined
    ) {
      errors.push(`${label} has inconsistent local poster metadata`);
      valid = false;
    }
  }
  if (value.originalTitle !== undefined && !isNonEmptyString(value.originalTitle)) {
    errors.push(`${label}.originalTitle must not be empty`);
    valid = false;
  }
  if (value.officialUrl !== undefined && !isHttpsUrl(value.officialUrl)) {
    errors.push(`${label}.officialUrl must be an HTTPS URL`);
    valid = false;
  }
  return valid;
}

function validateTheater(value: unknown, index: number, errors: string[]): value is Theater {
  const label = `theaters[${index}]`;
  if (!isRecord(value)) {
    errors.push(`${label} must be an object`);
    return false;
  }
  let valid = true;
  if (!isNonEmptyString(value.id) || !ID_PATTERN.test(value.id)) {
    errors.push(`${label}.id is invalid`);
    valid = false;
  }
  for (const field of ["name", "area", "description"] as const) {
    if (!isNonEmptyString(value[field])) {
      errors.push(`${label}.${field} is required`);
      valid = false;
    }
  }
  if (!isHttpsUrl(value.officialUrl)) {
    errors.push(`${label}.officialUrl must be an HTTPS URL`);
    valid = false;
  }
  if (value.ticketUrl !== undefined && !isHttpsUrl(value.ticketUrl)) {
    errors.push(`${label}.ticketUrl must be an HTTPS URL`);
    valid = false;
  }
  return valid;
}

function validateScreening(value: unknown, index: number, errors: string[]): value is Screening {
  const label = `screenings[${index}]`;
  if (!isRecord(value)) {
    errors.push(`${label} must be an object`);
    return false;
  }
  let valid = true;
  for (const field of ["id", "movieId", "theaterId"] as const) {
    if (!isNonEmptyString(value[field]) || !ID_PATTERN.test(value[field])) {
      errors.push(`${label}.${field} is invalid`);
      valid = false;
    }
  }
  if (!isNonEmptyString(value.date) || !isValidDateString(value.date)) {
    errors.push(`${label}.date is invalid`);
    valid = false;
  }
  if (!isNonEmptyString(value.startTime) || !TIME_PATTERN.test(value.startTime)) {
    errors.push(`${label}.startTime is invalid`);
    valid = false;
  }
  if (!isNonEmptyString(value.endTime) || !TIME_PATTERN.test(value.endTime)) {
    errors.push(`${label}.endTime is invalid`);
    valid = false;
  }
  if (
    typeof value.startTime === "string" &&
    typeof value.endTime === "string" &&
    TIME_PATTERN.test(value.startTime) &&
    TIME_PATTERN.test(value.endTime)
  ) {
    const toMinutes = (time: string): number => {
      const [hour = 0, minute = 0] = time.split(":").map(Number);
      return hour * 60 + minute;
    };
    const startMinutes = (value.startsNextDay === true ? 1440 : 0) + toMinutes(value.startTime);
    const endMinutes = (value.endsNextDay === true ? 1440 : 0) + toMinutes(value.endTime);
    if (endMinutes <= startMinutes) {
      errors.push(`${label}.endTime must be after startTime`);
      valid = false;
    }
  }
  if (value.ticketUrl !== undefined && !isHttpsUrl(value.ticketUrl)) {
    errors.push(`${label}.ticketUrl must be an HTTPS URL`);
    valid = false;
  }
  for (const field of ["startsNextDay", "endsNextDay"] as const) {
    if (value[field] !== undefined && typeof value[field] !== "boolean") {
      errors.push(`${label}.${field} must be a boolean`);
      valid = false;
    }
  }
  for (const field of ["formatLabel", "screenName", "salesStatus"] as const) {
    if (value[field] !== undefined && !isNonEmptyString(value[field])) {
      errors.push(`${label}.${field} must not be empty`);
      valid = false;
    }
  }
  if (value.sourceUrl !== undefined && !isHttpsUrl(value.sourceUrl)) {
    errors.push(`${label}.sourceUrl must be an HTTPS URL`);
    valid = false;
  }
  return valid;
}

function validateSource(
  value: unknown,
  index: number,
  errors: string[],
): value is DataSourceStatus {
  const label = `sources[${index}]`;
  if (!isRecord(value)) {
    errors.push(`${label} must be an object`);
    return false;
  }
  let valid = true;
  for (const field of ["providerId", "theaterId"] as const) {
    if (!isNonEmptyString(value[field]) || !ID_PATTERN.test(value[field])) {
      errors.push(`${label}.${field} is invalid`);
      valid = false;
    }
  }
  if (!isNonEmptyString(value.theaterName)) {
    errors.push(`${label}.theaterName is required`);
    valid = false;
  }
  if (!isHttpsUrl(value.sourceUrl)) {
    errors.push(`${label}.sourceUrl must be an HTTPS URL`);
    valid = false;
  }
  if (!isNonEmptyString(value.fetchedAt) || Number.isNaN(Date.parse(value.fetchedAt))) {
    errors.push(`${label}.fetchedAt must be an ISO date`);
    valid = false;
  }
  if (value.status !== "success" && value.status !== "failed") {
    errors.push(`${label}.status is invalid`);
    valid = false;
  }
  return valid;
}

function duplicateValues(values: string[]): string[] {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const value of values) {
    if (seen.has(value)) duplicates.add(value);
    seen.add(value);
  }
  return [...duplicates];
}

async function validatePosterPaths(
  movies: Movie[],
  publicRoot: string,
  errors: string[],
): Promise<void> {
  const normalizedRoot = resolve(publicRoot);
  for (const movie of movies) {
    if (isAllowedTmdbImageUrl(movie.posterPath)) continue;
    const poster = resolve(normalizedRoot, movie.posterPath);
    if (!poster.startsWith(`${normalizedRoot}${sep}`)) {
      errors.push(`Poster path escapes public directory: ${movie.posterPath}`);
      continue;
    }
    try {
      await access(poster);
    } catch {
      errors.push(`Poster does not exist: ${movie.posterPath}`);
    }
  }
}

export async function validateAppData(
  input: unknown,
  options: ValidationOptions = {},
): Promise<string[]> {
  const errors: string[] = [];
  if (!isRecord(input)) return ["Root data must be an object"];

  const serializedInput = JSON.stringify(input);
  if (/TMDB_API_READ_TOKEN|Bearer\s+[A-Za-z0-9._~-]+/u.test(serializedInput)) {
    errors.push("Generated data contains a credential marker");
  }

  if (input.schemaVersion !== 1) errors.push("schemaVersion must be 1");
  if (!isNonEmptyString(input.generatedAt) || Number.isNaN(Date.parse(input.generatedAt))) {
    errors.push("generatedAt must be an ISO date");
  }
  if (input.timezone !== "Asia/Tokyo") errors.push("timezone must be Asia/Tokyo");
  const dataMode: DataMode = input.dataMode === "real" ? "real" : "sample";
  if (input.dataMode !== "sample" && input.dataMode !== "real") {
    errors.push("dataMode must be sample or real");
  }

  const dates = Array.isArray(input.dates) ? input.dates : [];
  const movieValues = Array.isArray(input.movies) ? input.movies : [];
  const theaterValues = Array.isArray(input.theaters) ? input.theaters : [];
  const screeningValues = Array.isArray(input.screenings) ? input.screenings : [];
  const sourceValues = Array.isArray(input.sources) ? input.sources : [];
  if (!Array.isArray(input.dates)) errors.push("dates must be an array");
  if (!Array.isArray(input.movies)) errors.push("movies must be an array");
  if (!Array.isArray(input.theaters)) errors.push("theaters must be an array");
  if (!Array.isArray(input.screenings)) errors.push("screenings must be an array");
  if (!Array.isArray(input.sources)) errors.push("sources must be an array");

  const validDates = dates.filter(
    (date): date is string => typeof date === "string" && isValidDateString(date),
  );
  if (validDates.length !== dates.length) errors.push("dates contains an invalid date");
  const expectedDates = createDateRange(options.now ?? new Date());
  if (dates.length !== 3 || dates.some((date, index) => date !== expectedDates[index])) {
    errors.push(`dates must be the current three Tokyo dates: ${expectedDates.join(", ")}`);
  }

  const movies = movieValues.filter((movie, index): movie is Movie =>
    validateMovie(movie, index, dataMode, errors, options.checkPosters !== false),
  );
  const theaters = theaterValues.filter((theater, index): theater is Theater =>
    validateTheater(theater, index, errors),
  );
  const screenings = screeningValues.filter((screening, index): screening is Screening =>
    validateScreening(screening, index, errors),
  );
  const sources = sourceValues.filter((source, index): source is DataSourceStatus =>
    validateSource(source, index, errors),
  );

  if (dataMode === "sample") {
    if (movies.length < 8) errors.push("At least 8 movies are required in sample mode");
    if (theaters.length < 4) errors.push("At least 4 theaters are required in sample mode");
    if (sources.length === 0) errors.push("At least one source is required in sample mode");
  } else {
    if (movies.length === 0) errors.push("At least one movie is required in real mode");
    if (theaters.length !== 3) errors.push("Exactly three theaters are required in real mode");
    if (
      theaters.some((theater) => !REAL_THEATER_IDS.has(theater.id)) ||
      REAL_THEATER_IDS.size !== theaters.length
    ) {
      errors.push("Real mode contains an unexpected theater");
    }
    const sourceProviderIds = new Set(sources.map((source) => source.providerId));
    if (
      sources.length !== 3 ||
      sourceProviderIds.size !== 3 ||
      [...REAL_PROVIDER_IDS].some((providerId) => !sourceProviderIds.has(providerId))
    ) {
      errors.push("All three real-data sources must be represented");
    }
    if (!sources.some((source) => source.status === "success")) {
      errors.push("At least one real-data source must be successful");
    }
    for (const source of sources) {
      if (!isAllowedRealUrl(source.sourceUrl)) {
        errors.push(`Real source URL is not allowed: ${source.sourceUrl}`);
      }
      const expectedTheaterId = REAL_PROVIDER_THEATER_IDS.get(source.providerId);
      if (expectedTheaterId !== source.theaterId) {
        errors.push(`Real source theater does not match its provider: ${source.providerId}`);
      }
    }
    for (const theater of theaters) {
      if (
        !isAllowedRealUrl(theater.officialUrl) ||
        (theater.ticketUrl !== undefined && !isAllowedRealUrl(theater.ticketUrl))
      ) {
        errors.push(`Real theater URL is not allowed: ${theater.id}`);
      }
    }
    for (const movie of movies) {
      if (movie.officialUrl !== undefined && !isAllowedRealUrl(movie.officialUrl)) {
        errors.push(`Real movie URL is not allowed: ${movie.id}`);
      }
    }
    const coverage = isRecord(input.posterCoverage) ? input.posterCoverage : undefined;
    if (options.checkPosters !== false && !coverage) {
      errors.push("Real data must include posterCoverage");
    } else if (options.checkPosters !== false && coverage) {
      const eligibleCount = movies.filter(
        (movie) => movie.posterMatchStatus !== "not-applicable",
      ).length;
      const matchedCount = movies.filter((movie) => movie.posterMatchStatus === "matched").length;
      const notApplicableCount = movies.length - eligibleCount;
      const unmatchedTitles = movies
        .filter((movie) => movie.posterMatchStatus === "unmatched")
        .map((movie) => movie.title);
      const expectedPercent =
        eligibleCount === 0 ? 100 : Number(((matchedCount / eligibleCount) * 100).toFixed(1));
      if (
        coverage.eligibleCount !== eligibleCount ||
        coverage.matchedCount !== matchedCount ||
        coverage.notApplicableCount !== notApplicableCount ||
        coverage.coveragePercent !== expectedPercent ||
        !Array.isArray(coverage.unmatchedTitles) ||
        coverage.unmatchedTitles.length !== unmatchedTitles.length ||
        unmatchedTitles.some(
          (title, index) =>
            !Array.isArray(coverage.unmatchedTitles) || coverage.unmatchedTitles[index] !== title,
        )
      ) {
        errors.push("Real posterCoverage does not match movie metadata");
      }
      if (movies.length > 0 && matchedCount === 0) {
        errors.push("Real TMDB poster matching must contain at least one match");
      }
    }
  }
  for (const [label, ids] of [
    [
      "movie",
      movies.flatMap((movie) => [movie.id, ...(movie.aliases ?? []).map((alias) => alias.id)]),
    ],
    ["TMDB", movies.flatMap((movie) => (movie.tmdbId ? [String(movie.tmdbId)] : []))],
    ["theater", theaters.map((theater) => theater.id)],
    ["screening", screenings.map((screening) => screening.id)],
  ] as const) {
    const duplicates = duplicateValues(ids);
    if (duplicates.length > 0) errors.push(`Duplicate ${label} IDs: ${duplicates.join(", ")}`);
  }

  const movieIds = new Set(movies.map((movie) => movie.id));
  const theaterIds = new Set(theaters.map((theater) => theater.id));
  const dateSet = new Set(validDates);
  const scheduleKeys: string[] = [];
  for (const screening of screenings) {
    if (!movieIds.has(screening.movieId)) {
      errors.push(`Unknown movie reference: ${screening.movieId}`);
    }
    if (!theaterIds.has(screening.theaterId)) {
      errors.push(`Unknown theater reference: ${screening.theaterId}`);
    }
    if (!dateSet.has(screening.date)) {
      errors.push(`Screening date is not available: ${screening.date}`);
    }
    scheduleKeys.push(
      [
        screening.movieId,
        screening.theaterId,
        screening.date,
        screening.startTime,
        dataMode === "real" ? (screening.screenName ?? "") : "",
        dataMode === "real" ? (screening.formatLabel ?? "") : "",
      ].join("|"),
    );
    if (dataMode === "real") {
      if (!isAllowedRealUrl(screening.sourceUrl)) {
        errors.push(
          `Real screening source URL is not allowed: ${screening.sourceUrl ?? "missing"}`,
        );
      }
      if (screening.ticketUrl !== undefined && !isAllowedRealUrl(screening.ticketUrl)) {
        errors.push(`Real ticket URL is not allowed: ${screening.ticketUrl}`);
      }
    }
  }
  const duplicateSchedules = duplicateValues(scheduleKeys);
  if (duplicateSchedules.length > 0) {
    errors.push(`Duplicate screenings: ${duplicateSchedules.join(", ")}`);
  }

  for (const movie of movies) {
    if (!screenings.some((screening) => screening.movieId === movie.id)) {
      errors.push(`Movie has no screening: ${movie.id}`);
    }
  }
  for (const theater of theaters) {
    if (dataMode === "real") {
      const source = sources.find((item) => item.theaterId === theater.id);
      const hasScreenings = screenings.some((screening) => screening.theaterId === theater.id);
      if (source?.status === "failed" && hasScreenings) {
        errors.push(`Failed real-data source has screenings: ${theater.id}`);
      }
      if (source?.status === "success" && !hasScreenings) {
        errors.push(`Successful real-data source has no screenings: ${theater.id}`);
      }
    }
    if (dataMode !== "sample") continue;
    for (const date of validDates) {
      const daily = screenings.filter(
        (screening) => screening.theaterId === theater.id && screening.date === date,
      );
      const dailyMovieIds = new Set(daily.map((screening) => screening.movieId));
      if (dailyMovieIds.size < 3) {
        errors.push(`${theater.id} has fewer than 3 movies on ${date}`);
      }
      for (const movieId of dailyMovieIds) {
        if (daily.filter((screening) => screening.movieId === movieId).length < 2) {
          errors.push(`${theater.id}/${movieId}/${date} has fewer than 2 screenings`);
        }
      }
    }
  }

  if (options.checkPosters !== false) {
    await validatePosterPaths(
      movies,
      options.publicRoot ?? resolve(process.cwd(), "public"),
      errors,
    );
  }
  return errors;
}

async function main(): Promise<void> {
  const inputPath = resolve(process.cwd(), "src/data/generated.json");
  const parsed: unknown = JSON.parse(await readFile(inputPath, "utf8"));
  const errors = await validateAppData(parsed);
  if (errors.length > 0) {
    for (const error of errors) console.error(`- ${error}`);
    process.exitCode = 1;
    return;
  }
  console.log(`Data validation passed: ${inputPath}`);
}

const entryPath = process.argv[1];
if (entryPath && import.meta.url === pathToFileURL(resolve(entryPath)).href) {
  await main();
}
