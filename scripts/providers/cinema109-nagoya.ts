import { isUtf8 } from "node:buffer";
import { load, type CheerioAPI } from "cheerio";
import { decode } from "iconv-lite";
import type { Theater } from "../../src/domain/types";
import type { SafeHttpClient } from "./http-client";
import {
  sanitizeProviderUrl,
  parseScheduleClock,
  uniqueRawScreenings,
  type RawScreening,
  type ScheduleProvider,
} from "./types";

const PROVIDER_ID = "cinema109-nagoya";
const THEATER_ID = "cinema109-nagoya";
const THEATER_NAME = "109シネマズ名古屋";
const ENTRY_URL = "https://109cinemas.net/nagoya/";
const SCHEDULE_HOSTS = new Set(["109cinemas.net"]);
const ALLOWED_HOSTS = new Set(["cinema.109cinemas.net", "109cinemas.net"]);

const theater: Theater = {
  id: THEATER_ID,
  name: THEATER_NAME,
  area: "名古屋・ささしま",
  description: "マーケットスクエアささしま内の映画館です。",
  officialUrl: ENTRY_URL,
  ticketUrl: "https://cinema.109cinemas.net/cgi-bin/pc/site/det.cgi?tsc=1149",
};

export function decodeCinema109Html(body: Uint8Array, contentType = ""): string {
  if (/charset\s*=\s*["']?euc-jp/iu.test(contentType) || (!contentType && !isUtf8(body))) {
    return decode(Buffer.from(body), "euc-jp");
  }
  return new TextDecoder("utf-8", { fatal: true }).decode(body);
}

function scheduleLinks(html: string, baseUrl: string): Map<string, string> {
  const $ = load(html);
  const links = new Map<string, string>();
  $("a[href], iframe[src]").each((_, element) => {
    const link = $(element);
    const href = sanitizeProviderUrl(
      link.attr("href") ?? link.attr("src"),
      baseUrl,
      SCHEDULE_HOSTS,
    );
    if (!href) return;
    const url = new URL(href);
    const day = /^\/nagoya\/schedules\/(\d{8})\.html$/u.exec(url.pathname)?.[1];
    if (day && url.searchParams.get("theater_code") === "A1") links.set(day, href);
  });
  return links;
}

function screeningTimes(startText: string, endText: string) {
  const start = parseScheduleClock(startText);
  const end = parseScheduleClock(endText);
  return {
    startTime: start.time,
    endTime: end.time,
    startsNextDay: start.nextDay || undefined,
    endsNextDay: end.nextDay || start.nextDay || end.time <= start.time || undefined,
  };
}

function salesStatus(className: string): string | undefined {
  if (/\bstatus1\b/u.test(className)) return "空席あり";
  if (/\bstatus2\b/u.test(className)) return "残席わずか";
  if (/\bstatus3\b/u.test(className)) return "満席";
  if (/\bstatus4\b/u.test(className)) return "販売終了または販売開始前";
  return undefined;
}

export function parseCinema109Html(html: string, date: string, sourceUrl: string): RawScreening[] {
  const $ = load(html);
  if (new URL(sourceUrl).hostname === "109cinemas.net") {
    return parseDailySchedule($, date, sourceUrl);
  }

  // Older EUC-JP ticket pages use a separate block per screen.
  if ($(".com_schedule_body1").length === 0) {
    throw new Error("109 Cinemas schedule structure was not found");
  }

  const results: RawScreening[] = [];
  $(".com_schedule_body1 .inner1").each((_, element) => {
    const block = $(element);
    const title = block.find(".work_head1 .content_ja .work_name1").first().text().trim();
    if (!title) return;
    const alternateTitle = block.find(".work_head1 .content_en .work_name1").first().text().trim();
    const durationText = block.find(".com_screening_time1").first().text();
    const duration = Number(/(\d+)\s*分/u.exec(durationText)?.[1]);
    const screenName = block.find(".work_head2 .content_ja").first().text().trim() || undefined;
    const detailUrl = sanitizeProviderUrl(
      block.find(".work_head1 .com_button10").first().attr("href"),
      sourceUrl,
      ALLOWED_HOSTS,
    );

    block.find(".com_select_screening_time_item1").each((__, item) => {
      const link = $(item);
      const timeText = link.find(".time1").first().text().replace(/\s+/gu, "");
      const match = /(\d{1,2}:\d{2})[～~-](\d{1,2}:\d{2})/u.exec(timeText);
      if (!match?.[1] || !match[2]) return;
      results.push({
        providerId: PROVIDER_ID,
        providerMovieId: detailUrl ? new URL(detailUrl).pathname : undefined,
        theaterId: THEATER_ID,
        theaterName: THEATER_NAME,
        rawTitle: title,
        ...(alternateTitle ? { alternateTitle } : {}),
        durationMinutes: Number.isInteger(duration) && duration > 0 ? duration : undefined,
        date,
        ...screeningTimes(match[1], match[2]),
        screenName,
        salesStatus: salesStatus(link.attr("class") ?? ""),
        reservationUrl: sanitizeProviderUrl(link.attr("href"), sourceUrl, ALLOWED_HOSTS),
        detailUrl,
        sourceUrl,
      });
    });
  });

  if (results.length === 0) {
    const notice = $(".com_schedule_body1").text().replace(/\s+/gu, " ");
    if (/上映.*(?:未定|ありません|公開前)|スケジュール.*(?:未定|ありません|公開前)/u.test(notice)) {
      return [];
    }
    throw new Error(`109 Cinemas returned no parseable screenings for ${date}`);
  }
  return uniqueRawScreenings(results);
}

function parseDailySchedule($: CheerioAPI, date: string, sourceUrl: string): RawScreening[] {
  const publishedDate = $("h1 time").first().text().trim().replaceAll("/", "-");
  if (publishedDate !== date || !$("title").text().includes(THEATER_NAME)) {
    throw new Error(`Unexpected 109 Cinemas theater or date for ${date}: ${sourceUrl}`);
  }

  const screenings: RawScreening[] = [];
  $("article").each((_, element) => {
    const movie = $(element);
    const rawTitle = movie.find("header h2").first().text().trim();
    const alternateTitle = movie.find('header [lang="en"]').first().text().trim();
    const detailUrl = sanitizeProviderUrl(
      movie.find("header a[href]").first().attr("href"),
      sourceUrl,
      ALLOWED_HOSTS,
    );
    const slots = movie.find("li[data-date], li:has(time.start)");
    if (!rawTitle || !slots.length) throw new Error(`Incomplete 109 Cinemas listing: ${sourceUrl}`);

    slots.each((__, slot) => {
      const item = $(slot);
      // One movie may have several timetables, each with its own screen and format.
      const screen = item.prevAll("li.theatre").first();
      const screenName = screen.find("a").first().text().trim();
      const formatLabel = screen
        .contents()
        .filter((_, node) => node.type === "text")
        .text()
        .trim();
      const duration = Number(/(\d+)\s*分/u.exec(screen.find("small").text())?.[1]);
      const status = item.find("div").first().text().trim();
      const link = item.find("time.start").closest("a[href]").attr("href");
      const closed = item.find(".close, .soldout").length > 0;
      screenings.push({
        providerId: PROVIDER_ID,
        providerMovieId: detailUrl ? new URL(detailUrl).pathname : undefined,
        theaterId: THEATER_ID,
        theaterName: THEATER_NAME,
        rawTitle,
        alternateTitle: alternateTitle || undefined,
        durationMinutes: duration > 0 ? duration : undefined,
        date,
        ...screeningTimes(item.find("time.start").text(), item.find("time.end").text()),
        screenName: screenName || undefined,
        formatLabel: formatLabel || undefined,
        salesStatus: status === "購入" ? "販売中" : status || undefined,
        reservationUrl: closed ? undefined : sanitizeProviderUrl(link, sourceUrl, ALLOWED_HOSTS),
        detailUrl,
        sourceUrl,
      });
    });
  });
  if (!screenings.length) {
    if (/上映スケジュールは(?:未定|公開前)|上映予定はありません/u.test($("body").text())) return [];
    throw new Error(`109 Cinemas returned no parseable screenings for ${date}: ${sourceUrl}`);
  }
  return uniqueRawScreenings(screenings);
}

export function createCinema109Provider(client: SafeHttpClient): ScheduleProvider {
  return {
    providerId: PROVIDER_ID,
    theater,
    theaterName: THEATER_NAME,
    sourceUrl: ENTRY_URL,
    async fetch(dates, fetchedAt) {
      const options = { allowedHosts: SCHEDULE_HOSTS, expected: "html" } as const;
      const index = await client.get(ENTRY_URL, options);
      if (!index) throw new Error("109 Cinemas date list was not found");
      const links = scheduleLinks(decodeCinema109Html(index.body, index.contentType), index.url);
      const dailyResults = await Promise.all(
        dates.map(async (date) => {
          const url = links.get(date.replaceAll("-", ""));
          if (!url) return [];
          const response = await client.get(url, options);
          if (!response) throw new Error(`109 Cinemas schedule was not found: ${url}`);
          const html = decodeCinema109Html(response.body, response.contentType);
          return parseCinema109Html(html, date, response.url);
        }),
      );
      const screenings = uniqueRawScreenings(dailyResults.flat());
      if (screenings.length === 0) {
        throw new Error("109 Cinemas returned no screenings across the requested dates");
      }
      return {
        theater,
        source: {
          providerId: PROVIDER_ID,
          theaterId: THEATER_ID,
          theaterName: THEATER_NAME,
          sourceUrl: ENTRY_URL,
          fetchedAt,
          status: "success",
        },
        screenings,
      };
    },
  };
}
