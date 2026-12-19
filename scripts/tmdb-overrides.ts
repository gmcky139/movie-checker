export type TmdbOverride = number | null;

export type TmdbMatchRule = {
  query: string;
  acceptedTitles?: readonly string[];
  releaseYear?: number;
  officialUrl?: string;
};

// These are broadcasts rather than TMDB movie releases. Keep the exclusions explicit and reviewable.
export const TMDB_OVERRIDES: Readonly<Record<string, TmdbOverride>> = Object.freeze({
  "【0803】2026 長岡まつり大花火大会": null,
  "2026長岡まつり大花火大会 ライブ中継(8/3(月))": null,
  "NMIXX 1ST WORLD TOUR IN JAPAN LIVE VIEWING": null,
  // Confirmed animated 2016 release. Avoid the same Japanese title used by the 2026 remake.
  モアナと伝説の海: 277834,
  // Two 2026 results share the title. The Japanese release opened on October 16.
  mentor: 1575872,
});

const TMDB_DECORATION_PATTERNS: readonly RegExp[] = [
  /^月イチ35mmフィルム上映\s*/u,
  /\s*絶叫上映\s*$/u,
  /\s*[（(]午前十時の映画祭\d+[）)]\s*$/u,
  /\s*[<＜]ファミリーシアター[>＞]\s*$/u,
  /\s*[[【(（][^\]】)）]*(?:SCREENX|字幕|吹替|グリーティング付|おこさまシネマ|舞台挨拶)[^\]】)）]*[\]】)）]\s*/giu,
  /\s*\[ODS\]\s*$/iu,
  /^舞台挨拶中継付き\)\s*/u,
  /\s*(?:(?:公開記念|特大ヒット御礼)\s*)?舞台挨拶(?:\s*(?:全国同時生中継|中継|付き))?\s*$/u,
  /\s*トークイベント上映\s*$/u,
  /\s*(?:4K(?:\s*(?:デジタル)?(?:リマスター|レストア))?(?:版)?|再上映|リテイク版)\s*$/iu,
];

function stripOuterTitleQuotes(value: string): string {
  const match = /^(?:『([^』]+)』|「([^」]+)」)$/u.exec(value.trim());
  return match?.[1] ?? match?.[2] ?? value.trim();
}

export function splitScreeningTitle(title: string): { title: string; label: string } {
  let query = title.normalize("NFKC").trim();
  const labels: string[] = [];
  for (const pattern of TMDB_DECORATION_PATTERNS) {
    query = query
      .replace(pattern, (match) => {
        labels.push(match.trim().replace(/^舞台挨拶中継付き\)$/u, "舞台挨拶中継付き"));
        return " ";
      })
      .trim();
  }
  query = stripOuterTitleQuotes(query).replace(/\s+/gu, " ").trim();
  return query ? { title: query, label: labels.join("・") } : { title, label: "" };
}

export function tmdbSearchTitle(title: string): string {
  return splitScreeningTitle(title).title;
}

// Only controlled title variants are queried. Candidate titles must still pass exact normalized matching.
export const TMDB_MATCH_RULES: Readonly<Record<string, TmdbMatchRule>> = Object.freeze({
  // The Japanese December releases share their titles with older films.
  VIVANT: { query: "VIVANT", releaseYear: 2026 },
  風林火山: { query: "風林火山", releaseYear: 2026 },
  "ミラ・ジョヴォヴィッチ in プロテクター": {
    query: "Protector",
    releaseYear: 2026,
  },
  // The shortened listing also fits other 2026 Gavan releases. Require the VS ライヤ page.
  "Vシネクスト超宇宙刑事ギャバン インフィニティ...[ODS]": {
    query: "超宇宙刑事ギャバン インフィニティVSライヤ",
    releaseYear: 2026,
    officialUrl: "https://109cinemas.net/movies/6001.html",
  },
  "1971、ハイジャック事件": {
    query: "하이재킹",
    // Region JP reports the Japanese theatrical release year for this 2024 Korean film.
    releaseYear: 2026,
  },
  "A.I(午前十時の映画祭16)": {
    query: "A.I.",
    acceptedTitles: ["A.I. Artificial Intelligence"],
    releaseYear: 2001,
  },
  "Vシネクスト「仮面ライダーカブト20th 天を...[ODS]": {
    query: "仮面ライダーカブト20th 天を継ぐもの",
    releaseYear: 2026,
    officialUrl: "https://109cinemas.net/movies/5754.html",
  },
  "『だぁれかさんとアソぼ?』絶叫上映": {
    query: "だぁれかさんとアソぼ?",
    acceptedTitles: ["だぁれかさんとアソぼ?"],
    releaseYear: 2026,
  },
  "【トイ・ストーリーシアター/吹替】 トイ・ストーリー5": {
    query: "トイ・ストーリー5",
    acceptedTitles: ["Toy Story 5"],
    releaseYear: 2026,
  },
  "<マジLOVEライブ上映>うたの☆プリンスさまっ♪ マジLOVEスターリッシュツアーズ<発声OK> 再上映": {
    query: "劇場版 うたの☆プリンスさまっ♪ マジLOVEスターリッシュツアーズ",
    releaseYear: 2022,
  },
  "『キングダム 魂の決戦』特大ヒット御礼舞台挨拶全国同時生中継": {
    query: "キングダム 魂の決戦",
  },
  "キングダム 魂の決戦[舞台挨拶中継]": {
    query: "キングダム 魂の決戦",
  },
  "舞台挨拶中継付き)キングダム 魂の決戦": {
    query: "キングダム 魂の決戦",
  },
  "『ゼンブ・オブ・トーキョー』日向坂46四期生11名バースデー記念特別再上映": {
    query: "ゼンブ・オブ・トーキョー",
    releaseYear: 2024,
  },
  "スパイダーマン...[SCREENX・吹替][グリーティング付]": {
    query: "スパイダーマン: ブランド・ニュー・デイ",
    acceptedTitles: ["Spider-Man: Brand New Day"],
    releaseYear: 2026,
  },
  "スパイダーマン ブランド・ニュー・デイ": {
    query: "スパイダーマン：ブランド・ニュー・デイ",
    acceptedTitles: ["Spider-Man: Brand New Day"],
    releaseYear: 2026,
  },
  "スパイダーマン: ブランド・ニュー・デイ": {
    query: "スパイダーマン：ブランド・ニュー・デイ",
    acceptedTitles: ["Spider-Man: Brand New Day"],
    releaseYear: 2026,
  },
  "ザ・ファーザー・ミスアドベンチャー...": {
    query: "ザ・ファーザー・ミスアドベンチャー・オブ・クリフ・ブース",
    releaseYear: 2026,
    officialUrl: "https://109cinemas.net/movies/5905.html",
  },
  // The filmed stage production opened in November 2026 under this TMDB title.
  ジャイアント: {
    query: "Giant - The Play",
    releaseYear: 2026,
  },
  バイオハザード: {
    query: "バイオハザード",
    releaseYear: 2026,
    officialUrl: "https://109cinemas.net/movies/5682.html",
  },
  "パウ・パトロール ザ・ダイノ・ムービー <ファミリーシアター>": {
    query: "パウ・パトロール ザ・ダイノ・ムービー",
    releaseYear: 2026,
  },
  "パウ・パトロール...[吹替[パウっと!ファミリーシアター": {
    query: "パウ・パトロール ザ・ダイノ・ムービー",
    acceptedTitles: ["パウ・パトロール ザ・ダイノ・ムービー"],
    releaseYear: 2026,
  },
  "パプリカ 4Kリマスター版": {
    query: "パプリカ",
    releaseYear: 2006,
  },
  "ブリジット・ジョーンズの日記 4Kレストア": {
    query: "ブリジット・ジョーンズの日記",
    releaseYear: 2001,
  },
  "映画クレヨンしんちゃん 奇々怪々!オラの妖怪バケーション": {
    query: "クレヨンしんちゃん 奇々怪々",
    acceptedTitles: ["クレヨンしんちゃん 奇々怪々!オラの妖怪バケ~ション"],
    releaseYear: 2026,
  },
  "映画館デビュー×パウっと!ファミリーシアター)吹替 パウ・パトロール ザ・ダイノ・ムービー": {
    query: "パウ・パトロール ザ・ダイノ・ムービー",
    acceptedTitles: ["パウ・パトロール ザ・ダイノ・ムービー"],
    releaseYear: 2026,
  },
  "劇場シリーズ【第一部】メイドインアビス 目覚める神秘": {
    query: "メイドインアビス 目覚める神秘",
    releaseYear: 2026,
  },
  "劇場版 『遊☆戯☆王 THE DARK SIDE OF DIMENSIONS リバイバル』上映": {
    query: "遊☆戯☆王 THE DARK SIDE OF DIMENSIONS",
    releaseYear: 2016,
  },
  "怪談(午前十時の映画祭16)": {
    query: "怪談",
    releaseYear: 1965,
  },
  "装甲騎兵ボトムズ 灰色の魔女(ヘクセ)第1作": {
    query: "装甲騎兵ボトムズ 灰色の魔女 第1作",
    releaseYear: 2026,
  },
  男ともだち: {
    query: "男ともだち",
    releaseYear: 2026,
  },
  "月イチ35mmフィルム上映 『魔性の夏 四谷怪談より』": {
    query: "魔性の夏 四谷怪談より",
    releaseYear: 1981,
  },
});
