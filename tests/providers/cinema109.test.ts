import { encode } from "iconv-lite";
import {
  createCinema109Provider,
  decodeCinema109Html,
  parseCinema109Html,
} from "../../scripts/providers/cinema109-nagoya";
import { SafeHttpClient } from "../../scripts/providers/http-client";

const sourceUrl = "https://cinema.109cinemas.net/cgi-bin/pc/site/det.cgi?tsc=1149&ymd=2026-07-31";

const entryUrl = "https://109cinemas.net/nagoya/";
const dailyPath = "/nagoya/schedules/20260731.html?theater_code=A1";
const dailyUrl = new URL(dailyPath, entryUrl).href;
const ticketUrl = "https://cinema.109cinemas.net/cgi-bin/pc/resv/resv_shw_ppt.cgi?tsc=A1&stt=0900";

function dailyPage(date: string, reservation = ticketUrl): string {
  return `<!doctype html><title>${date} - 上映スケジュール | 109シネマズ名古屋</title>
    <h1><time>${date.replaceAll("-", "/")}</time></h1>
    <article>
      <header><a href="/movies/123.html">
        <h2>作品A[字幕]</h2><p lang="en">SUB]Film A</p>
      </a></header>
      <ul class="timetable">
        <li class="theatre"><a>シアター<span>5</span></a> ScreenX <br><small>115分</small></li>
        <li class="check_date"><a href="${reservation}">
          <time class="start">09:00</time>~<time class="end">11:10</time>
          <div class="remaining">残りわずか</div></a></li>
        <li><time class="start">12:00</time>~<time class="end">14:10</time>
          <div class="close">販売終了</div></li>
      </ul>
      <ul class="timetable">
        <li class="theatre"><a>シアター<span>2</span></a> 2D <small>115分</small></li>
        <li><time class="start">22:00</time>~<time class="end">24:10</time>
          <div class="soldout">売り切れ</div></li>
      </ul>
    </article>`;
}

describe("109 Cinemas Nagoya daily schedule", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("fetches only published Nagoya links for requested dates, including an iframe", async () => {
    const index = `<!doctype html>
      <iframe src="${dailyPath}"></iframe>
      <a href="${dailyPath}">7/31</a>
      <a href="schedules/20260801.html?theater_code=A1">8/1</a>
      <a href="schedules/20260802.html?theater_code=B2">別館</a>
      <a href="https://example.org/nagoya/schedules/20260802.html?theater_code=A1">外部</a>
      <a href="schedules/20260803.html?theater_code=A1">8/3</a>`;
    const fetchMock = vi.fn(async (url: URL) => {
      const body =
        url.href === entryUrl
          ? index
          : dailyPage(url.href === dailyUrl ? "2026-07-31" : "2026-08-01");
      return new Response(body, { headers: { "Content-Type": "text/html; charset=UTF-8" } });
    });
    vi.stubGlobal("fetch", fetchMock);
    const result = await createCinema109Provider(new SafeHttpClient()).fetch(
      ["2026-07-31", "2026-08-01", "2026-08-02"],
      "2026-07-31T00:00:00Z",
    );
    expect(fetchMock.mock.calls.map(([url]) => url.href)).toEqual([
      entryUrl,
      dailyUrl,
      "https://109cinemas.net/nagoya/schedules/20260801.html?theater_code=A1",
    ]);
    expect(result.screenings).toHaveLength(6);
    expect(result.screenings[0]).toMatchObject({
      date: "2026-07-31",
      rawTitle: "作品A[字幕]",
      alternateTitle: "SUB]Film A",
      durationMinutes: 115,
      screenName: "シアター5",
      formatLabel: "ScreenX",
      startTime: "09:00",
      endTime: "11:10",
      salesStatus: "残りわずか",
      reservationUrl: ticketUrl,
      detailUrl: "https://109cinemas.net/movies/123.html",
      sourceUrl: dailyUrl,
    });
    expect(result.screenings[1]?.reservationUrl).toBeUndefined();
    expect(result.screenings[1]?.salesStatus).toBe("販売終了");
    expect(result.screenings[2]).toMatchObject({
      screenName: "シアター2",
      formatLabel: "2D",
      endTime: "00:10",
      endsNextDay: true,
      salesStatus: "売り切れ",
    });
    expect(result.screenings[2]?.reservationUrl).toBeUndefined();
    expect(result.screenings[3]?.date).toBe("2026-08-01");
  });

  it("fails the provider when the index contains no requested schedule", async () => {
    vi.stubGlobal(
      "fetch",
      async () => new Response("<html></html>", { headers: { "Content-Type": "text/html" } }),
    );
    await expect(
      createCinema109Provider(new SafeHttpClient()).fetch(["2026-07-31"], "2026-07-31T00:00:00Z"),
    ).rejects.toThrow(/no screenings/u);
  });

  it("keeps the time when a ticket link is unsafe", () => {
    const rows = parseCinema109Html(
      dailyPage("2026-07-31", "javascript:alert(1)"),
      "2026-07-31",
      dailyUrl,
    );
    expect(rows[0]?.startTime).toBe("09:00");
    expect(rows[0]?.reservationUrl).toBeUndefined();
  });

  it("rejects the wrong date, another theater and damaged showtimes", () => {
    const html = dailyPage("2026-07-31");
    expect(() => parseCinema109Html(html, "2026-08-01", dailyUrl)).toThrow(/date/u);
    expect(() =>
      parseCinema109Html(html.replace("名古屋", "別館"), "2026-07-31", dailyUrl),
    ).toThrow(/theater/u);
    expect(() => parseCinema109Html(html.replace("11:10", "不明"), "2026-07-31", dailyUrl)).toThrow(
      /clock/u,
    );
  });
});

function fixture(reservationUrl: string): string {
  return `<!doctype html><html><body><div class="com_schedule_body1">
    <div class="inner1">
      <div class="work_head1"><div class="content_ja">
        <h2 class="work_name1">作品A[SCREENX・字幕]</h2>
        <span class="com_screening_time1">115分</span>
        <a class="com_button10" href="https://109cinemas.net/movies/123.html">作品詳細</a>
      </div><div class="content_en"><h2 class="work_name1">SUB]Film A</h2></div></div>
      <div class="work_head2"><h3 class="content_ja">シアター5</h3></div>
      <a class="com_select_screening_time_item1 status1" href="${reservationUrl}">
        <span class="time1">08:50<span>～11:00</span></span>
      </a>
      <a class="com_select_screening_time_item1 status4" href="">
        <span class="time1">24:30<span>～26:40</span></span>
      </a>
    </div>
  </div></body></html>`;
}

describe("109 Cinemas adapter", () => {
  it("parses multiple screenings, duration, screen, status, and overnight times", () => {
    const screenings = parseCinema109Html(
      fixture("https://cinema.109cinemas.net/cgi-bin/pc/resv/resv.cgi?movie=123&amp;time=0850"),
      "2026-07-31",
      sourceUrl,
    );
    expect(screenings).toHaveLength(2);
    expect(screenings[0]).toMatchObject({
      rawTitle: "作品A[SCREENX・字幕]",
      alternateTitle: "SUB]Film A",
      durationMinutes: 115,
      screenName: "シアター5",
      startTime: "08:50",
      endTime: "11:00",
      salesStatus: "空席あり",
    });
    expect(screenings[0]?.reservationUrl).toContain("cinema.109cinemas.net");
    expect(screenings[1]).toMatchObject({
      startTime: "00:30",
      endTime: "02:40",
      startsNextDay: true,
      endsNextDay: true,
      salesStatus: "販売終了または販売開始前",
    });
  });

  it("decodes an EUC-JP response before parsing", () => {
    const encoded = encode(fixture(""), "euc-jp");
    const decoded = decodeCinema109Html(encoded);
    expect(decoded).toContain("作品A");
    expect(parseCinema109Html(decoded, "2026-07-31", sourceUrl)).toHaveLength(2);
  });

  it("parses multiple movies shown on different screens", () => {
    const secondMovie = `
      <div class="inner1">
        <div class="work_head1"><div class="content_ja">
          <h2 class="work_name1">作品B（吹替版）</h2>
          <span class="com_screening_time1">95分</span>
        </div></div>
        <div class="work_head2"><h3 class="content_ja">シアター2</h3></div>
        <a class="com_select_screening_time_item1 status2" href="">
          <span class="time1">12:10<span>～13:45</span></span>
        </a>
      </div>`;
    const html = fixture("").replace("</div></body></html>", `${secondMovie}</div></body></html>`);
    const screenings = parseCinema109Html(html, "2026-07-31", sourceUrl);
    expect(new Set(screenings.map((screening) => screening.rawTitle))).toEqual(
      new Set(["作品A[SCREENX・字幕]", "作品B（吹替版）"]),
    );
    expect(new Set(screenings.map((screening) => screening.screenName))).toEqual(
      new Set(["シアター5", "シアター2"]),
    );
  });

  it("discards a reservation URL outside the allowlist without losing the screening", () => {
    const [screening] = parseCinema109Html(
      fixture("https://example.net/unsafe"),
      "2026-07-31",
      sourceUrl,
    );
    expect(screening).toBeDefined();
    expect(screening?.reservationUrl).toBeUndefined();
  });

  it("detects an empty or changed document structure", () => {
    expect(() => parseCinema109Html("<html></html>", "2026-07-31", sourceUrl)).toThrow(
      /structure/u,
    );
    expect(() =>
      parseCinema109Html('<div class="com_schedule_body1"></div>', "2026-07-31", sourceUrl),
    ).toThrow(/no parseable screenings/u);
  });

  it("accepts a recognized unpublished-day notice without inventing screenings", () => {
    expect(
      parseCinema109Html(
        '<div class="com_schedule_body1"><p>上映スケジュールは公開前です</p></div>',
        "2026-08-03",
        sourceUrl,
      ),
    ).toEqual([]);
  });
});
