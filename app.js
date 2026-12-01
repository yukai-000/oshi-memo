// ============================================================
// 推しメモ帳 (端末保存版) - 画面の動き
//
// データはすべて、この端末のブラウザ (IndexedDB) に保存します。
// サーバーやログインは使いません。保存の処理は store.js にまとめています。
// ============================================================

import * as store from "./store.js?v=20261201-1"; // ?v= は更新時に変えるバージョン番号

// 初回の色の項目 (これも自由に追加・削除・編集できる)
const DEFAULT_COLOR_FIELDS = [
  { id: "hair", label: "髪の色" },
  { id: "eye", label: "目の色" },
];
// 初回の日付の項目 (デビュー日など。これも自由に追加・削除・編集できる)
const DEFAULT_DATE_FIELDS = [
  { id: "debut", label: "デビュー日" },
];
// 初回ログイン時の登録項目 (あとから画面で自由に追加・削除・編集できる)
const DEFAULT_FIELDS = [
  { id: "name", label: "名前" },
  { id: "furigana", label: "ふりがな" },          // 一覧のあいうえお順・検索に使う
  { id: "office", label: "事務所" },
  { id: "fanmark", label: "ファンマーク" },
  { id: "fanart", label: "ファンアート" },
  { id: "thumbnail", label: "サムネイル" },      // サムネイル用イラストのタグなど
  { id: "voice", label: "ボイス" },
  { id: "egosearch", label: "エゴサーチ" },
];
// 以前の初期項目 (この 4 つのまま使っている人には、新しい項目を自動で足す)
const OLD_DEFAULT_IDS = "name,office,fanmark,fanart";
// 投稿テンプレートの初期値 ({項目名} の部分に登録内容が入る)
const DEFAULT_POST_TEMPLATE = "{ファンアート}";
// 前の初期の項目名 (このまま使っている人は、1 回だけ新しい名前「ファンアート」に変える)
const OLD_FANART_LABEL = "ファンアートタグ", NEW_FANART_LABEL = "ファンアート";
// 新しい Vtuber に最初から作るフォルダ
const DEFAULT_FOLDER = "通常衣装";
// 何日バックアップしていないと、お知らせを出すか
const BACKUP_REMIND_DAYS = 30;

// アプリ全体の状態
const state = {
  ready: false,      // 読み込みが終わったか
  lastBackupAt: 0,   // 最後にバックアップを書き出した日時 (ミリ秒)
  persisted: false,  // ブラウザに「消さないで」とお願いできたか
  fields: [],        // 登録項目 [{id, label}]
  colorFields: [],   // 色の項目 [{id, label}] (髪の色・目の色など)
  dateFields: [],    // 日付の項目 [{id, label}] (デビュー日・推し始めた日など)
  postTemplates: [], // X に投稿するときの文章の型 [{id, name, text}] (2 つ以上なら投稿するときに選ぶ)
  vtubers: [],       // Vtuber の一覧 [{id, values, folders}]
  images: [],        // 選択中の Vtuber の画像の一覧 [{id, folder, name, thumb, ...}]
  selectedId: null,  // 選択中の Vtuber の ID
  folder: null,      // 選択中のフォルダ名
  memoOpenId: null,  // 「メモを開く」で開いている推しの ID
  editingId: null,   // 編集ダイアログで編集中の Vtuber (null なら新規追加)
  events: [],        // カレンダーの予定 [{id, vtuberId, date: "2026-10-25", time: "20:00" か "", title, memo}]
  view: null,        // "calendar" ならカレンダーを表示中
  cal: null,         // カレンダーで表示中の月と選んだ日 {y, m, sel: "2026-10-25"}
  editingEventId: null, // 編集中の予定 (null なら新しい予定)
  lastEventVtuber: null, // 最後に予定を登録した推し (次に追加するとき最初に選んでおく)
  backToCal: null,   // カレンダーから推しのページに来たとき、戻る先の月と日 {y, m, sel}
  drawingsOpenId: null, // 記録を「すべて見る」にしている推しの ID
  editingDrawing: null, // 編集中の記録 {vid, id} (id が null なら新しい記録)
};
const thumbUrls = new Map();    // サムネイル画像の表示用 URL (作り直さないよう保存)

// よく使う要素を短く取れるようにする
const $ = (sel) => document.querySelector(sel);

// 新しい ID を作る (英数字 32 文字)
const newId = () => {
  if (crypto.randomUUID) return crypto.randomUUID().replace(/-/g, "");
  // randomUUID が無い古いブラウザ用: ランダムな 16 バイトを 16 進数にする
  return [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
};

// 選択中の Vtuber を返す
const current = () => state.vtubers.find((v) => v.id === state.selectedId);

// Vtuber の見出し (一番上の項目の値) を返す
function titleOf(v) {
  const first = state.fields[0];
  return (first && (v.values || {})[first.id]) || "(名前未設定)";
}

// エラーをまとめて表示する
function fail(e) {
  console.error(e);
  toast("エラー: " + (e.code || e.message));
}

// ===== お知らせ (アップデート後に 1 回だけ表示) =====
// 新しいお知らせは、この一覧の「一番上」に足していく。
// id は前のお知らせより大きい数字にすること (見たかどうかの判定に使う)。
const NEWS = [
  {
    id: 12,
    date: "2026/12/01",
    items: [
      "記録に画像を4枚まで付けられるようになりました。まとめて選ぶこともでき、右上の ✕ で1枚ずつ外せます。",
    ],
  },
  {
    id: 11,
    date: "2026/12/01",
    items: [
      "画像の並び順を変えられるようになりました。画像をドラッグする（スマホは少し長押ししてから動かす）と、好きな順番に並べ替えられます。",
      "あとから追加した画像は、一番最後（右端）に入るようになりました。今まで保存していた画像は、追加した順（古いものが左）に並び替わります。",
    ],
  },
  {
    id: 10,
    date: "2026/10/21",
    items: [
      "「記録」機能を追加しました。推しのページから、イラストや小説などを投稿した日・リンク・メモ・画像を記録できます。カレンダーからも追加でき、📝 のアイコンで表示されます。",
      "画像を追加するときに、リンクも登録できるようになりました。画像を開いたときの「🔗 開く」からリンク先を見ることができます。",
      "予定の「📲 カレンダーに追加」から、スマホなどのカレンダーアプリに予定を追加できるようになりました。",
      "推しリストを「事務所ごと」に並べられるようになりました。推しリストの上の「並び」ボタンで切り替えられます。",
      "予定や記録を追加するときの推しの選択欄で、名前やふりがなを入力して検索できるようになりました。",
    ],
  },
  {
    id: 9,
    date: "2026/10/19",
    items: [
      "アプリの名前を「Oshi Memo」に変更しました。",
      "カレンダー機能を追加しました。上のバーの「📅 カレンダー」から、誕生日・記念日の閲覧と予定の登録ができます。グッズ販売やライブ情報などの登録にご活用ください。\nまた、推しのページにここで登録した予定が表示されるようになりました。\n予定がある当日は、画面上部のお知らせにも表示されます。",
    ],
  },
  {
    id: 8,
    date: "2026/10/13",
    items: [
      "色に RGB も表示されるようになりました。RGB の部分を押すとコピーできます。",
    ],
  },
  {
    id: 7,
    date: "2026/10/13",
    items: [
      "投稿テンプレートを複数登録できるようになりました。2つ以上ある場合は「𝕏で投稿」を押したときに選択できます。",
      "画像のフォルダを「◀ 左へ」「右へ ▶」で並べ替えられるようになりました。",
    ],
  },
  {
    id: 6,
    date: "2026/10/10",
    items: [
      "アンケートを始めました。欲しい機能やご感想を教えてください。「⚙ 項目・設定」の一番下にある「アンケートに答える」から開けます。",
    ],
  },
  {
    id: 5,
    date: "2026/10/09",
    items: [
      "デビュー日などの記念日も、1 か月前からカウントダウンできるようになりました。「編集」で日付の項目の「1 か月前からカウントダウン」にチェックを入れると、画面の上の「📅 もうすぐ記念日」に出ます。",
    ],
  },
  {
    id: 4,
    date: "2026/10/09",
    items: [
      "推しのページに「メモ」を追加しました。「編集」の文字の項目の下に自由に書けます。ページでは「メモを開く」を押すと表示されます (押してもコピーはされません)。",
    ],
  },
  {
    id: 3,
    date: "2026/10/09",
    items: [
      "推しごとに、項目を非表示にできるようになりました。「編集」で項目名の右の「非表示」を押してください (タグが無い推しなどに)。",
    ],
  },
  {
    id: 2,
    date: "2026/10/09",
    items: [
      "「デビュー日」などの日付の項目を追加しました。「⚙ 項目・設定」の「日付の項目」で、推し始めた日なども自由に追加できます。記念日の当日は画面の上にお知らせが出ます。",
      "誕生日に「年」も入れられるようになりました (入れなくても大丈夫です)。",
    ],
  },
  {
    id: 1,
    date: "2026/10/09",
    items: [
      "使い方マニュアルの最後に「保存する画像について」「データと通信について」「アプリの変更・公開終了について」の注意点を追加しました。",
    ],
  },
];

// 一番新しいお知らせの番号
function latestNewsId() {
  return Math.max(0, ...NEWS.map((n) => n.id));
}

// まだ見ていないお知らせがあれば表示して、「見た」ことを保存する
function showNews(seenId) {
  const unread = NEWS.filter((n) => n.id > seenId);
  if (!unread.length) return;
  // 同じ日付のお知らせは、1 つの見出しにまとめて表示する (新しい順のまま)
  const byDate = new Map();
  for (const n of unread) byDate.set(n.date, [...(byDate.get(n.date) || []), ...n.items]);
  $("#news-body").innerHTML = [...byDate].map(([date, items]) =>
    `<h3>${esc(date)}</h3><ul class="help-list">${items.map((t) => `<li>${esc(t)}</li>`).join("")}</ul>`
  ).join("");
  $("#dlg-news").showModal();
  store.saveSettings({ newsSeen: latestNewsId() }).catch(fail);
}

// ------------------------------------------------------------
// 起動・データの読み込み
// ------------------------------------------------------------
async function start() {
  try {
    // 設定 (初めて開いたときは初期の項目を作る)
    let settings = await store.getSettings();
    if (!settings) {
      settings = { fields: DEFAULT_FIELDS, colorFields: DEFAULT_COLOR_FIELDS, dateFields: DEFAULT_DATE_FIELDS, postTemplate: DEFAULT_POST_TEMPLATE, lastBackupAt: 0, fanartRenamed: true };
      await store.saveSettings(settings);
    }
    // 1 回だけ (前の 4 項目の入れ替えより先に行う): 項目名「ファンアートタグ」→「ファンアート」
    if (!settings.fanartRenamed) {
      const patch = renameFanartLabel(settings) || {};
      Object.assign(settings, patch, { fanartRenamed: true });
      await store.saveSettings({ ...patch, fanartRenamed: true });
    }
    // 以前の初期項目のまま (自分で項目を変えていない) なら、新しい初期項目に入れ替える
    if (settings.fields && settings.fields.map((f) => f.id).join(",") === OLD_DEFAULT_IDS) {
      settings.fields = DEFAULT_FIELDS;
      await store.saveSettings({ fields: DEFAULT_FIELDS });
    }
    applySettings(settings);
    await loadVtubers();
    state.ready = true;
    $("#loading").hidden = true;
    $("#topbar").hidden = false;
    $("#detail").hidden = false;
    render();
    // 初めて開いたときは「はじめに・注意点」を表示
    // (初めての人にはお知らせは出さず、今あるお知らせは「見た」ことにする)
    if (!settings.introSeen) {
      $("#dlg-help").showModal();
      store.saveSettings({ introSeen: true, newsSeen: latestNewsId() }).catch(fail);
    } else {
      showNews(settings.newsSeen || 0);
    }
    // ブラウザに「このサイトのデータを勝手に消さないで」とお願いする
    state.persisted = await store.requestPersist().catch(() => false);
  } catch (e) {
    $("#loading").textContent = "データを読み込めませんでした。プライベートブラウズ (シークレットモード) では使えないことがあります。";
    console.error(e);
  }
}

function applySettings(settings) {
  state.fields = settings.fields || DEFAULT_FIELDS;
  state.colorFields = settings.colorFields || DEFAULT_COLOR_FIELDS;
  state.dateFields = settings.dateFields || DEFAULT_DATE_FIELDS;
  state.postTemplates = templatesOf(settings);
  state.lastBackupAt = settings.lastBackupAt || 0;
  state.events = cleanEvents(settings.events);
}

// Vtuber の一覧を読み直す
async function loadVtubers() {
  state.vtubers = (await store.listVtubers()).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  const v = current();
  if (state.selectedId && !v) state.selectedId = null; // 選択中の人が消えていたら選択を外す
  // 選択中のフォルダが無くなっていたら最初のフォルダを開く
  if (v && !(v.folders || []).includes(state.folder)) state.folder = (v.folders || [])[0] || null;
}

// 選択中の Vtuber の画像を読み直す
async function loadImages() {
  const id = state.selectedId;
  if (!id) {
    state.images = [];
    return;
  }
  const list = await store.listImages(id);
  // 読み込み中に別の Vtuber に切り替えていたら、古い結果は使わない
  if (state.selectedId !== id) return;
  state.images = sortImages(list); // 並べ替えた順 (あとから追加した画像は最後)
}

// 画像の並び順: 並べ替えで付けた order の小さい順。order が無い画像 (前からある画像) は追加した順
// 新しい画像の順番の数字 (今の時刻。同じミリ秒に何枚か追加しても、追加した順になるよう少しずつ足す)
let orderSeq = 0;
const nextOrder = () => Date.now() + (orderSeq++ % 1000) / 1000;
const imageOrderKey = (img) => (typeof img.order === "number" ? img.order : img.createdAt || 0);
function sortImages(list) {
  return list.sort((a, b) => imageOrderKey(a) - imageOrderKey(b) || (a.createdAt || 0) - (b.createdAt || 0));
}
// 並べ替えた順番を保存する (公開版: この端末の中に保存)
function saveImageOrder(ids) {
  const orders = Object.fromEntries(ids.map((id, i) => [id, i]));
  state.images.forEach((img) => { if (img.id in orders) img.order = orders[img.id]; });
  sortImages(state.images);
  store.setImageOrders(orders).then(reload).catch(fail);
}

// 何かを保存したあとに呼ぶ: 読み直して描き直す
async function reload() {
  applySettings((await store.getSettings()) || {});
  await loadVtubers();
  await loadImages();
  render();
}

// 別のタブで変更されたときも読み直す
store.onOtherTabChange(() => reload().catch(fail));

// ------------------------------------------------------------
// 通知とコピー
// ------------------------------------------------------------
let toastTimer;
function toast(msg) {
  const el = $("#toast");
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), 1800);
}

async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // 古いブラウザ向けの予備の方法
    const ta = document.createElement("textarea");
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    ta.remove();
  }
  toast(`「${text}」をコピーしました`);
}

// 値をコピー用のチップに分ける
//  - 改行ごとに 1 つのチップ
//  - 「#タグA #タグB」のように # で始まる言葉が並んでいたら 1 つずつに分ける
function splitValue(value) {
  const parts = [];
  for (const line of value.split(/\r?\n/)) {
    const t = line.trim();
    if (!t) continue;
    const words = t.split(/\s+/);
    if (words.length > 1 && words.every((w) => /^[#＃]/.test(w))) parts.push(...words);
    else parts.push(t);
  }
  return parts;
}

// 「#a1b2c3」の形かどうか
const isHex = (s) => /^#[0-9a-f]{6}$/i.test(s || "");

// HTML に文字を入れるときに記号を無害化する
function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

// ------------------------------------------------------------
// 誕生日
// ------------------------------------------------------------
// 誕生日が登録されているか ({m: 月, d: 日})
// 日付 {y?, m, d} が正しく入っているか (年は無くても OK)
const isDate = (x) => !!x && x.m >= 1 && x.m <= 12 && x.d >= 1 && x.d <= 31 && (x.y == null || (x.y >= 1 && x.y <= 9999));
const hasBirthday = (v) => isDate(v.birthday);

// 指定した年・月の日付を作る (その月に無い日は月末にする。例: うるう年以外の 2/29 → 2/28)
function dateIn(year, month, day) {
  const last = new Date(year, month, 0).getDate(); // その月の最終日
  return new Date(year, month - 1, Math.min(day, last));
}

// 今日の日付 (時刻は 0 時にそろえる)
function todayDate() {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

// ------------------------------------------------------------
// 確認・入力のポップアップ (ブラウザの confirm / prompt の代わり)
//  - 確認: askConfirm({ title, body, ok, danger }) → 押したのが実行ボタンなら true
//  - 入力: askText({ title, label, value, body, ok }) → 入力した文字 (やめたときは null)
//  ※ body は HTML として表示するので、人が入力した文字を入れるときは esc() を通すこと
// ------------------------------------------------------------
function askDialog({ title, body = "", ok, danger = false, cancel = "やめる", input = null }) {
  const d = $("#dlg-ask"), inp = $("#ask-input");
  $("#ask-title").textContent = title;
  $("#ask-body").innerHTML = body;
  $("#ask-body").hidden = !body;
  $("#ask-ok").textContent = ok;
  $("#ask-ok").className = danger ? "danger-fill" : "primary"; // 元に戻せない操作は赤いボタン
  $("#ask-cancel").textContent = cancel;
  $("#ask-field").hidden = !input;
  if (input) {
    $("#ask-label").textContent = input.label;
    inp.value = input.value || "";
  }
  d.returnValue = "";
  d.showModal();
  // 入力: すぐ打てるように選んでおく / 確認: うっかり Enter で実行しないよう「やめる」を選んでおく
  if (input) { inp.focus(); inp.select(); } else $("#ask-cancel").focus();
  return new Promise((resolve) => {
    d.addEventListener("close", () => {
      const yes = d.returnValue === "ok";
      resolve(input ? (yes ? inp.value : null) : yes);
    }, { once: true });
  });
}
const askConfirm = (o) => askDialog(o);
const askText = ({ label, value, ...o }) => askDialog({ cancel: "キャンセル", ...o, input: { label, value } });
// 入力欄で Enter (日本語の変換中は除く) を押したら実行ボタンと同じにする
$("#ask-input").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.isComposing) {
    e.preventDefault();
    $("#dlg-ask").close("ok");
  }
});

// 前の初期の項目名「ファンアートタグ」を「ファンアート」に変える (自分で名前を変えている人はそのまま)
//  - 変えたら、投稿テンプレートの {ファンアートタグ} も {ファンアート} にする
//  - 戻り値: 変えるべき設定 (変えるものが無ければ null)
function renameFanartLabel(s) {
  const fields = Array.isArray(s.fields) ? s.fields : [];
  // テンプレートを一度も保存していない人は、前の初期テンプレート {ファンアートタグ} を使っていたことになる
  const stored = Array.isArray(s.postTemplates) || typeof s.postTemplate === "string";
  let tpls = templatesOf(stored ? s : { ...s, postTemplate: `{${OLD_FANART_LABEL}}` });
  const f = fields.find((x) => x && x.label === OLD_FANART_LABEL);
  const rename = f && !fields.some((x) => x && x.label === NEW_FANART_LABEL);
  if (rename) tpls = tpls.map((t) => ({ ...t, text: t.text.split(`{${OLD_FANART_LABEL}}`).join(`{${NEW_FANART_LABEL}}`) }));
  return {
    ...(rename ? { fields: fields.map((x) => (x === f ? { ...x, label: NEW_FANART_LABEL } : x)) } : {}),
    postTemplates: tpls,
    postTemplate: tpls.find((t) => t.text.trim())?.text || "",
  };
}

// 投稿テンプレートの一覧を、保存されている設定から作る
//  - 複数の形 (postTemplates) があればそれを使う。壊れた行は捨てる
//  - 前の 1 つだけの形 (postTemplate) なら、それを「テンプレート1」にする
function templatesOf(s = {}) {
  if (Array.isArray(s.postTemplates)) {
    return s.postTemplates
      .filter((t) => t && typeof t.text === "string")
      .map((t, i) => ({ id: typeof t.id === "string" && t.id ? t.id : "t" + (i + 1), name: typeof t.name === "string" && t.name.trim() ? t.name : `テンプレート${i + 1}`, text: t.text }));
  }
  return [{ id: "t1", name: "テンプレート1", text: typeof s.postTemplate === "string" ? s.postTemplate : DEFAULT_POST_TEMPLATE }];
}

// メモ (文字でないときは空として扱う)
const memoOf = (v) => (typeof v.memo === "string" ? v.memo : "");

// この推しで非表示にしている項目の ID の一覧 (文字・色・日付の項目に共通)
//  (一番上の文字の項目は一覧の「見出し」なので、並べ替えで一番上になったときは非表示にしない)
const hiddenOf = (v) => new Set((Array.isArray(v.hidden) ? v.hidden : []).filter((id) => id !== state.fields[0]?.id));

// 「2021年5月3日」「10月21日」(年が無いとき) の表示
const dateLabel = (x) => (x.y ? `${x.y}年` : "") + `${x.m}月${x.d}日`;

// 次の誕生日まであと何日か、カウントダウン中 (1 か月前から当日まで) か
function birthdayInfo(v) {
  if (!hasBirthday(v)) return null;
  const today = todayDate();
  const { m, d } = v.birthday;
  let next = dateIn(today.getFullYear(), m, d);
  if (next < today) next = dateIn(today.getFullYear() + 1, m, d);
  const days = Math.round((next - today) / 86400000);
  // 1 か月前の日 (例: 3/14 生まれ → 2/14 からカウント開始)
  const start = m === 1 ? dateIn(next.getFullYear() - 1, 12, d) : dateIn(next.getFullYear(), m - 1, d);
  // カウントダウンを OFF にした推しは、当日だけお知らせ・🎂・「今日！」を出す
  const counting = v.birthdayCountdown === false ? days === 0 : today >= start;
  return { days, counting, label: dateLabel(v.birthday) };
}

// 日付の項目 (デビュー日など) の情報
//  - isToday: 今日が記念日か
//  - years:   今日で何周年か (年が入っているときだけ)
//  - since:   その日からの経過 (例: 「5年5ヶ月」。年が入っていて、その日を過ぎているときだけ)
function dateInfo(x) {
  if (!isDate(x)) return null;
  const today = todayDate();
  // (年が未来の日付は、まだ記念日ではないので「今日」にしない)
  const isToday = dateIn(today.getFullYear(), x.m, x.d).getTime() === today.getTime() && !(x.y > today.getFullYear());
  let years = null, since = null;
  if (x.y) {
    // 経過した月数 (日にちがまだ来ていない月は数えない)
    const months = (today.getFullYear() - x.y) * 12 + (today.getMonth() + 1 - x.m) - (today.getDate() < x.d && !isToday ? 1 : 0);
    if (months >= 0) {
      const y = Math.floor(months / 12), mo = months % 12;
      since = y && mo ? `${y}年${mo}ヶ月` : y ? `${y}年` : mo ? `${mo}ヶ月` : "1ヶ月未満";
    }
    if (isToday) years = today.getFullYear() - x.y;
  }
  return { isToday, years, since, label: dateLabel(x) };
}

// 当日の表示 (例: 「🎉 今日で2周年！」。年が無い・その年の当日なら「🎉 今日！」)
const annivText = (info) => (info.years > 0 ? `🎉 今日で${info.years}周年！` : "🎉 今日！");

// この推しでカウントダウンする日付の項目の ID の一覧
const countdownOf = (v) => new Set(Array.isArray(v.countdown) ? v.countdown : []);

// 日付の項目の、次の記念日までのカウントダウン (1 か月前から前日まで)
//  - days:  あと何日か
//  - years: 次で何周年か (年が入っているときだけ)
function countdownInfo(x) {
  if (!isDate(x)) return null;
  const today = todayDate();
  let next = dateIn(today.getFullYear(), x.m, x.d);
  if (next < today) next = dateIn(today.getFullYear() + 1, x.m, x.d);
  const days = Math.round((next - today) / 86400000);
  // 1 か月前の日 (例: 3/14 → 2/14 からカウント開始)。当日 (days = 0) は「今日は記念日」のほうに出す
  const start = x.m === 1 ? dateIn(next.getFullYear() - 1, 12, x.d) : dateIn(next.getFullYear(), x.m - 1, x.d);
  const years = x.y ? next.getFullYear() - x.y : null;
  if (days === 0 || today < start || years < 0) return null; // 年が未来の日付は、まだ数えない
  return { days, years };
}

// 「4周年まで あと 16 日」(年が無い・その年の日付なら「あと 16 日」)
const countdownText = (c) => (c.years > 0 ? `${c.years}周年まで あと ${c.days} 日` : `あと ${c.days} 日`);

// もうすぐ記念日の項目の一覧 [{field, cd}] (カウントダウン ON で、非表示にしていないものだけ)
const upcomingAnniversaries = (v) => {
  const on = countdownOf(v), hidden = hiddenOf(v);
  return state.dateFields
    .filter((f) => on.has(f.id) && !hidden.has(f.id))
    .map((f) => ({ field: f, cd: countdownInfo((v.dates || {})[f.id]) }))
    .filter((x) => x.cd);
};

// 今日が記念日の項目の一覧 [{field, info}]
const todaysAnniversaries = (v) =>
  state.dateFields
    .filter((f) => !hiddenOf(v).has(f.id))
    .map((f) => ({ field: f, info: dateInfo((v.dates || {})[f.id]) }))
    .filter((x) => x.info && x.info.isToday);

// 「あと○日」「今日！」の表示
const daysLeftText = (days) => (days === 0 ? "🎉 今日！" : `あと ${days} 日`);

// 画面の一番上に出す「もうすぐ誕生日」のお知らせ
function birthdayBannerHtml() {
  // もうすぐ誕生日の人
  const bdays = state.vtubers
    .map((v) => ({ v, info: birthdayInfo(v) }))
    .filter((x) => x.info && x.info.counting)
    .sort((a, b) => a.info.days - b.info.days);
  // 今日が記念日 (デビュー日など) の人
  const annivs = state.vtubers.flatMap((v) => todaysAnniversaries(v).map((x) => ({ v, ...x })));
  // もうすぐ記念日 (カウントダウン ON の日付の項目。近い順)
  const soon = state.vtubers.flatMap((v) => upcomingAnniversaries(v).map((x) => ({ v, ...x })))
    .sort((a, b) => a.cd.days - b.cd.days);
  // 今日の予定 (期間の途中の日も入れる。終日が先、あとは時刻の早い順)
  const tkey = ymd(todayDate());
  const todays = state.events.filter((e) => eventCovers(e, tkey))
    .sort((a, b) => eventSortKey(a, tkey).localeCompare(eventSortKey(b, tkey)));
  if (!bdays.length && !soon.length && !annivs.length && !todays.length) return "";
  const hasAnniv = bdays.length || soon.length || annivs.length;
  // 左の列: 誕生日・記念日 / 右の列: 今日の予定 (どちらか片方だけのときは 1 列)
  return `
    <section class="bday-banner ${hasAnniv && todays.length ? "two" : ""}">
      ${hasAnniv ? `<div class="banner-col">` : ""}
      ${bdays.length ? `
      <h3>🎂 もうすぐ誕生日</h3>
      <ul>${bdays.map(({ v, info }) => `
        <li><button class="bday-item" data-select="${v.id}">
          ${avatarHtml(v, "avatar small")}
          <span class="bday-name">${esc(titleOf(v))}</span>
          <span class="bday-date">${info.label}</span>
          <span class="bday-left ${info.days === 0 ? "today" : ""}">${daysLeftText(info.days)}</span>
        </button></li>`).join("")}
      </ul>` : ""}
      ${soon.length ? `
      <h3 class="${bdays.length ? "banner-sub" : ""}">📅 もうすぐ記念日</h3>
      <ul>${soon.map(({ v, field, cd }) => `
        <li><button class="bday-item" data-select="${v.id}">
          ${avatarHtml(v, "avatar small")}
          <span class="bday-name">${esc(titleOf(v))}</span>
          <span class="bday-date">${esc(field.label)}</span>
          <span class="bday-left">${countdownText(cd)}</span>
        </button></li>`).join("")}
      </ul>` : ""}
      ${annivs.length ? `
      <h3 class="${bdays.length || soon.length ? "banner-sub" : ""}">🎉 今日は記念日</h3>
      <ul>${annivs.map(({ v, field, info }) => `
        <li><button class="bday-item" data-select="${v.id}">
          ${avatarHtml(v, "avatar small")}
          <span class="bday-name">${esc(titleOf(v))}</span>
          <span class="bday-date">${esc(field.label)}</span>
          <span class="bday-left today">${info.years > 0 ? `${info.years}周年` : "今日！"}</span>
        </button></li>`).join("")}
      </ul>` : ""}
      ${hasAnniv ? `</div>` : ""}
      ${todays.length ? `
      <div class="banner-col banner-events">
        <h3>📌 今日の予定</h3>
        <ul>${todays.map((e) => {
          const v = state.vtubers.find((x) => x.id === e.vtuberId);
          // 押すとカレンダーの今日を開く
          return `
          <li><button class="bday-item" data-open-cal>
            ${v ? avatarHtml(v, "avatar small") : ""}
            <span class="bday-name">${v ? esc(titleOf(v)) : "(削除した推し)"}</span>
            <span class="bday-left">${eventWhen(e)}</span>
            <span class="bday-date ev-title">${esc(e.title)}</span>
          </button>${eventLinkHtml(e)}</li>`;
        }).join("")}
        </ul>
      </div>` : ""}
    </section>`;
}

// ------------------------------------------------------------
// ☰ メニュー (Vtuber の一覧)
// ------------------------------------------------------------
// 検索や並べ替えのために文字をそろえる
//  - 全角英数→半角、大文字→小文字
//  - カタカナ→ひらがな (「ミライ」でも「みらい」でも見つかるように)
function normalize(s) {
  return String(s || "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\u30a1-\u30f6]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
}

// 「ふりがな」の項目を探す (項目名に ふりがな / フリガナ / よみがな / 読み などが入っているもの)
function furiganaField() {
  return state.fields.find((f) => /ふりがな|よみ|読み/.test(normalize(f.label)));
}

// あいうえお順に並べるときの読み (ふりがな → 無ければ見出しの名前)
function readingOf(v) {
  const ff = furiganaField();
  const first = state.fields[0];
  return normalize((ff && v.values[ff.id]) || (first && v.values[first.id]) || "");
}

function renderList() {
  const q = normalize($("#search").value.trim());
  const ul = $("#vtuber-list");
  ul.innerHTML = "";
  const ff = furiganaField();
  // 一覧に小さく出す項目 (見出しとふりがな以外で最初のもの。例: 事務所)
  const sub = state.fields.slice(1).find((f) => f !== ff);
  // あいうえお順に並べる (ひらがな → 英字など → 名前が空 の順)
  const group = (r) => (!r ? 2 : /^[\u3041-\u3096]/.test(r) ? 0 : 1);
  // お気に入り (★) の人は一番上にまとめる
  const list = [...state.vtubers].sort((a, b) => {
    const ra = readingOf(a), rb = readingOf(b);
    return (b.favorite ? 1 : 0) - (a.favorite ? 1 : 0) || group(ra) - group(rb) || ra.localeCompare(rb, "ja");
  });
  // 「事務所ごと」のときは、事務所の見出しを付けてまとめる (お気に入りは一番上の「★ お気に入り」に)
  const of = officeField(), byOffice = of && listGroupOn();
  $("#btn-group").hidden = !of || !state.vtubers.length;
  $("#btn-group").textContent = byOffice ? "並び: 事務所ごと ▾" : "並び: あいうえお順 ▾";
  const officeOf = (v) => ((v.values || {})[of.id] || "").trim();
  if (byOffice) {
    const NONE = "\uffff"; // 事務所が空の人は一番下
    const key = (v) => (v.favorite ? "" : officeOf(v) || NONE);
    list.sort((a, b) => {
      const ka = key(a), kb = key(b);
      return ka === kb ? 0 : ka === "" ? -1 : kb === "" ? 1 : ka === NONE ? 1 : kb === NONE ? -1 : ka.localeCompare(kb, "ja");
    }); // (同じ事務所の中は、上のあいうえお順のまま)
  }
  let lastGroup = null;
  for (const v of list) {
    // 検索: どれかの項目 (名前・ふりがな・事務所など) に検索語が含まれていれば表示
    const text = normalize(Object.values(v.values || {}).join(" "));
    if (q && !text.includes(q)) continue;
    if (byOffice) {
      const g = v.favorite ? "★ お気に入り" : officeOf(v) || "事務所なし";
      if (g !== lastGroup) {
        const h = document.createElement("li");
        h.className = "group-head";
        h.textContent = g;
        ul.appendChild(h);
        lastGroup = g;
      }
    }
    const li = document.createElement("li");
    // この推しで非表示にしている項目は、一覧の小さな文字にも出さない (検索には使う)
    const hidden = hiddenOf(v), vals = v.values || {};
    const ruby = ff && !hidden.has(ff.id) ? vals[ff.id] : "";
    const small = sub && !hidden.has(sub.id) ? vals[sub.id] : "";
    // 左にアイコン、右に ふりがな / 名前 / 事務所
    li.innerHTML =
      avatarHtml(v, "avatar") +
      `<div class="li-text">` +
      (ruby ? `<span class="ruby">${esc(ruby)}</span>` : "") +
      `<span class="name">${esc(titleOf(v))}</span>` +
      (small ? `<small>${esc(small)}</small>` : "") +
      `</div>` +
      // 右端の印: 記念日のカウントダウン中なら 📅、今日が記念日なら 🎉、誕生日のカウントダウン中なら 🎂、お気に入りなら ★
      `<span class="li-marks">${upcomingAnniversaries(v).length ? "📅" : ""}${todaysAnniversaries(v).length ? "🎉" : ""}${birthdayInfo(v)?.counting ? "🎂" : ""}${v.favorite ? '<span class="fav-mark">★</span>' : ""}</span>`;
    if (v.id === state.selectedId) li.classList.add("active");
    li.onclick = () => { select(v.id); closeDrawer(); };
    ul.appendChild(li);
  }
  if (!ul.children.length) {
    ul.innerHTML = `<li class="no-hit">${state.vtubers.length ? "見つかりませんでした" : "まだ登録がありません"}</li>`;
  }
}

// 事務所の項目 (ID が office か、項目名に「事務所」「所属」が入っているもの)
const officeField = () => state.fields.find((f) => f.id === "office") || state.fields.find((f) => /事務所|所属/.test(f.label));
// 推しリストの並び (この端末だけに覚えておく)
const LIST_GROUP_KEY = "oshimemo-list-group";
function listGroupOn() {
  try { return localStorage.getItem(LIST_GROUP_KEY) === "office"; } catch { return false; }
}
$("#btn-group").onclick = () => {
  try { localStorage.setItem(LIST_GROUP_KEY, listGroupOn() ? "kana" : "office"); } catch {}
  renderList();
};

// メニューを開く・閉じる
function openDrawer() {
  $("#drawer").classList.add("open");
  $("#drawer-backdrop").hidden = false;
  // PC ではすぐ検索できるように入力欄にカーソルを置く (スマホはキーボードが出て邪魔なのでしない)
  if (matchMedia("(hover: hover)").matches) setTimeout(() => $("#search").focus(), 150);
}
function closeDrawer() {
  $("#drawer").classList.remove("open");
  $("#drawer-backdrop").hidden = true;
}
$("#btn-menu").onclick = openDrawer;
$("#btn-close-menu").onclick = closeDrawer;
$("#drawer-backdrop").onclick = closeDrawer;
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeDrawer(); });

// ------------------------------------------------------------
// 右側の詳細を描く
// ------------------------------------------------------------
function thumbUrl(img) {
  // サムネイル (Blob) を画像として表示できる URL にする
  if (!thumbUrls.has(img.id)) thumbUrls.set(img.id, URL.createObjectURL(img.thumb));
  return thumbUrls.get(img.id);
}

function renderDetail() {
  if (state.view === "calendar") return renderCalendar(); // カレンダーを表示中
  const v = current();
  const main = $("#detail");
  if (!v) {
    main.innerHTML = backupNoticeHtml() + birthdayBannerHtml() + `
      <section class="card welcome">
        <p>左上の <b>☰</b> から推しを選んでください。</p>
        <button id="btn-welcome-menu" class="primary">☰ 一覧をひらく</button>
      </section>`;
    $("#btn-welcome-menu").onclick = openDrawer;
    bindBannerEvents();
    return;
  }
  const folders = v.folders || [];

  // 項目ごとの行 (値はチップにして押すとコピー)
  const hidden = hiddenOf(v);
  const rows = state.fields.filter((f) => !hidden.has(f.id)).map((f) => {
    const parts = splitValue(v.values[f.id] || "");
    const chips = parts.length
      ? parts.map((p) => `<button class="chip" data-copy="${esc(p)}" title="押すとコピー">${esc(p)}</button>`).join("")
      : `<span class="none">未登録</span>`;
    return `<dt>${esc(f.label)}</dt><dd>${chips}</dd>`;
  }).join("");

  // メモの行 (「メモを開く」を押すと開く。押してもコピーはしない)
  const memo = memoOf(v).trim();
  const memoOpen = state.memoOpenId === v.id;
  const memoRow = `<dt>メモ</dt><dd>${memo
    ? `<button type="button" id="btn-memo" class="memo-toggle" aria-expanded="${memoOpen}">${memoOpen ? "メモを閉じる ▲" : "メモを開く ▼"}</button>` +
      `<div class="oshi-memo-text" ${memoOpen ? "" : "hidden"}>${esc(memo)}</div>`
    : `<span class="none">未登録</span>`}</dd>`;

  // 色の行 (色見本・カラーコードを押すとカラーコード、R・G・B を押すとその数字だけをコピー)
  const colorRows = state.colorFields.filter((f) => !hidden.has(f.id)).map((f) => {
    const list = ((v.colors || {})[f.id] || []).filter(isHex);
    const swatches = list.length
      ? list.map((hex) =>
          `<div class="swatch">` +
          `<button type="button" class="swatch-main" data-copy="${hex.toUpperCase()}" title="押すとカラーコードをコピー">` +
          `<span class="swatch-color" style="background:${hex}"></span><span class="swatch-hex">${hex.toUpperCase()}</span></button>` +
          `<div class="swatch-rgb">` +
          hexToRgb(hex).map((n, i) => {
            const k = "RGB"[i];
            return `<button type="button" class="rgb-part" data-copy="${n}" title="押すと ${k} の値をコピー"><span class="rgb-key">${k}</span><span class="rgb-num">${n}</span></button>`;
          }).join("") +
          `</div>` +
          `</div>`
        ).join("")
      : `<span class="none">未登録</span>`;
    return `<dt>${esc(f.label)}</dt><dd class="swatches">${swatches}</dd>`;
  }).join("");

  // 誕生日の行 (1 か月前からカウントダウンを表示)
  const bday = birthdayInfo(v);
  const bdayRow = `<dt>誕生日</dt><dd>${bday
    ? `<span class="bday-text">${bday.label}</span>` +
      (bday.counting ? `<span class="bday-left ${bday.days === 0 ? "today" : ""}">${daysLeftText(bday.days)}</span>` : "")
    : `<span class="none">未登録</span>`}</dd>`;

  // 日付の項目の行 (経過した年月を表示。記念日の当日だけ「今日で○周年！」)
  const dateRows = state.dateFields.filter((f) => !hidden.has(f.id)).map((f) => {
    const info = dateInfo((v.dates || {})[f.id]);
    return `<dt>${esc(f.label)}</dt><dd>${info
      ? `<span class="bday-text">${info.label}</span>` +
        (info.isToday ? `<span class="bday-left today">${annivText(info)}</span>`
          : info.since ? `<span class="date-since">(${info.since})</span>` : "")
      : `<span class="none">未登録</span>`}</dd>`;
  }).join("");

  // 予定の行 (今日から先の予定を近い順に 3 件まで。押すとその日のカレンダーへ)
  const todayKey = ymd(todayDate());
  const nextEvents = state.events.filter((e) => e.vtuberId === v.id && eventEnd(e) >= todayKey) // 期間中の予定も出す
    .sort((a, b) => a.date.localeCompare(b.date) || eventSortKey(a, a.date).localeCompare(eventSortKey(b, b.date))).slice(0, 3);
  const eventRow = `<dt>予定</dt><dd class="oshi-events">${nextEvents.map((e) => {
    // 日付 (期間なら「10/17 (土)〜10/19 (月)」) と時刻
    const day = e.endDate ? `${md(e.date, true)}〜${md(e.endDate, true)}` : md(e.date, true);
    const time = e.allDay ? "" : e.time + (e.endTime ? `〜${e.endTime}` : "");
    return `<span class="cal-li"><button type="button" class="cal-item" data-cal-day="${e.date >= todayKey ? e.date : todayKey}" title="押すとカレンダーを開く">` +
      `<span class="cal-icon">📌</span><span>${day}</span>` +
      (time ? `<span class="cal-time">${time}</span>` : "") + `<span class="cal-what">${esc(e.title)}</span></button>${eventLinkHtml(e)}</span>`;
  }).join("") || `<span class="none">予定はありません</span>`}` +
    `<button type="button" id="btn-oshi-event" class="add-event-btn">＋ 予定を追加</button></dd>`;

  // 記録の行 (イラスト・小説などの投稿の記録。新しい順。最初は 3 件まで、「すべて見る」で全部)
  const drawings = drawingsOf(v);
  const showAll = state.drawingsOpenId === v.id;
  const drawRow = `<dt>記録</dt><dd class="oshi-drawings">` +
    (drawings.length ? `<span class="draw-count">これまで <b>${drawings.length}</b> 件</span>` : "") +
    (drawings.length ? (showAll ? drawings : drawings.slice(0, 3)).map((d) =>
      `<span class="cal-li"><button type="button" class="cal-item" data-drawing="${d.id}" title="押すと編集">` +
      `<span class="cal-icon">📝</span><span>${d.date.replace(/-/g, "/")}</span>` +
      (d.memo ? `<span class="cal-what">${esc(d.memo)}</span>` : "") + `</button>` +
      recThumbHtml(d) +
      (d.url ? `<a class="ev-link" href="${esc(d.url)}" target="_blank" rel="noopener noreferrer" title="${esc(d.url)}">🔗 開く</a>` : "") + `</span>`).join("")
      : `<span class="none">イラストや小説などを投稿した日を記録できます</span>`) +
    (drawings.length > 3 ? `<button type="button" id="btn-drawings-all" class="memo-toggle">${showAll ? "閉じる ▲" : `すべて見る (${drawings.length} 件) ▼`}</button>` : "") +
    `<button type="button" id="btn-add-drawing" class="add-event-btn">＋ 記録を追加</button></dd>`;

  // リンクの行 (押すと新しいタブで開く)
  const links = (v.links || []).filter((l) => safeUrl(l.url));
  const linkRow = `<dt>リンク</dt><dd>${links.length
    ? links.map((l) => `<a class="link-chip" href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">${esc(l.label || linkLabel(l.url))} ↗</a>`).join("")
    : `<span class="none">未登録</span>`}</dd>`;

  // フォルダのタブ (数字は画像の枚数)
  const tabs = folders.map((name) => {
    const count = state.images.filter((i) => i.folder === name).length;
    return `<button class="folder-tab ${name === state.folder ? "active" : ""}" data-folder="${esc(name)}">${esc(name)} <small>${count}</small></button>`;
  }).join("");

  // 画像の一覧 (フォルダを選んでいるときだけ)
  let imagesHtml = `<p class="empty">フォルダを選ぶか、「＋ フォルダ」で作ってください。</p>`;
  if (state.folder) {
    const thumbs = state.images.filter((i) => i.folder === state.folder).map((img) =>
      `<div class="thumb" data-thumb="${img.id}"><img src="${thumbUrl(img)}" data-open="${img.id}" alt="${esc(img.name)}" title="${esc(img.name)}" draggable="false">` +
      (img.memo ? `<p class="memo">${esc(img.memo)}</p>` : "") +
      `<button class="del" data-del="${img.id}" title="削除">✕</button></div>`
    ).join("");
    imagesHtml = `
      <div class="folder-tools">
        <button id="btn-upload" class="primary">画像を追加</button>
        <button id="btn-rename-folder">フォルダ名を変更</button>
        <button id="btn-delete-folder" class="danger">フォルダを削除</button>
        <span class="folder-move">
          <button id="btn-folder-left" title="このフォルダを左へ" ${folders.indexOf(state.folder) <= 0 ? "disabled" : ""}>◀ 左へ</button>
          <button id="btn-folder-right" title="このフォルダを右へ" ${folders.indexOf(state.folder) >= folders.length - 1 ? "disabled" : ""}>右へ ▶</button>
        </span>
        <input id="file-input" type="file" accept="image/*" multiple hidden>
      </div>
      <div class="dropzone" id="dropzone">ここに画像をドラッグ＆ドロップ / Ctrl+V で貼り付けでも追加できます</div>
      <div class="grid">${thumbs || '<p class="empty">まだ画像がありません</p>'}</div>`;
  }

  // カレンダーから来たときは「← カレンダーに戻る」
  const backBtn = state.backToCal ? `<button type="button" id="btn-back-cal" class="back-cal">← カレンダーに戻る</button>` : "";
  main.innerHTML = backBtn + backupNoticeHtml() + birthdayBannerHtml() + `
    <section class="card">
      <div class="card-head">
        <h2><span class="marker">${esc(titleOf(v))}</span>
          <button id="btn-fav" class="fav-btn ${v.favorite ? "on" : ""}" title="${v.favorite ? "お気に入りから外す" : "お気に入りにする"}">${v.favorite ? "★" : "☆"}</button></h2>
        <button id="btn-post" class="post-btn" title="投稿テンプレートの文章で X の投稿画面を開く">𝕏 で投稿</button>
        <button id="btn-edit">編集</button>
        <button id="btn-delete" class="danger">削除</button>
      </div>
      <div class="icon-area">
        <button id="btn-icon" class="icon-frame" title="押すとアイコンを${hasIcon(v) ? "変更" : "登録"}">
          ${hasIcon(v) ? `<img src="${esc(v.icon)}" alt="">` : `<span>＋<br>アイコン</span>`}
        </button>
        ${hasIcon(v) ? `<button id="btn-icon-remove" class="ghost">アイコンを外す</button>` : ""}
        <input id="icon-input" type="file" accept="image/*" hidden>
      </div>
      <dl class="fields">${rows}${memoRow}${colorRows}${bdayRow}${dateRows}${eventRow}${drawRow}${linkRow}</dl>
    </section>
    <section class="card">
      <div class="card-head"><h2>画像</h2><button id="btn-add-folder">＋ フォルダ</button></div>
      <div class="folders">${tabs}</div>
      ${imagesHtml}
    </section>`;

  bindDetailEvents(v);
}

// 詳細画面のボタンに動きを付ける
function bindDetailEvents(v) {
  // メモを開く・閉じる
  const memoBtn = document.getElementById("btn-memo");
  if (memoBtn) memoBtn.onclick = () => {
    state.memoOpenId = state.memoOpenId === v.id ? null : v.id;
    const open = state.memoOpenId === v.id;
    memoBtn.setAttribute("aria-expanded", open);
    memoBtn.textContent = open ? "メモを閉じる ▲" : "メモを開く ▼";
    memoBtn.nextElementSibling.hidden = !open;
  };
  // チップを押すとコピー
  document.querySelectorAll("[data-copy]").forEach((b) => (b.onclick = () => {
    copy(b.dataset.copy);
    // 押したチップに少しの間 ✓ を表示
    b.classList.add("copied");
    setTimeout(() => b.classList.remove("copied"), 1200);
  }));
  // フォルダのタブを押すと切り替え
  document.querySelectorAll("[data-folder]").forEach((b) => (b.onclick = () => {
    state.folder = b.dataset.folder;
    renderDetail();
  }));

  $("#btn-edit").onclick = () => openVtuberDialog(v);
  // 予定: 押すとその日のカレンダー、「＋ 予定を追加」はこの推しを選んだ状態で追加画面を開く
  document.querySelectorAll("[data-cal-day]").forEach((b) => (b.onclick = () => openCalendar(b.dataset.calDay)));
  $("#btn-oshi-event").onclick = () => openEventDialog(null, ymd(todayDate()), v.id);
  // 記録
  $("#btn-add-drawing").onclick = () => openDrawingDialog(v, null);
  document.querySelectorAll("[data-drawing]").forEach((b) => (b.onclick = () => openDrawingDialog(v, drawingsOf(v).find((d) => d.id === b.dataset.drawing))));
  if ($("#btn-drawings-all")) $("#btn-drawings-all").onclick = () => { state.drawingsOpenId = state.drawingsOpenId === v.id ? null : v.id; renderDetail(); };
  if ($("#btn-back-cal")) $("#btn-back-cal").onclick = () => history.back(); // 戻る操作と同じ (下の popstate で戻す)
  // お気に入りの切り替え
  $("#btn-fav").onclick = () => store.updateVtuber(v.id, { favorite: !v.favorite }).then(reload).catch(fail);
  // X の投稿画面を開く
  $("#btn-post").onclick = () => openPost(v);
  bindBannerEvents();
  // アイコンの登録・変更・削除
  const iconInput = $("#icon-input");
  $("#btn-icon").onclick = () => iconInput.click();
  iconInput.onchange = () => iconInput.files[0] && setIcon(v, iconInput.files[0]).catch(fail);
  if ($("#btn-icon-remove")) $("#btn-icon-remove").onclick = async () => {
    const yes = await askConfirm({ title: "アイコンを外しますか？", body: "名前の頭文字の表示に戻ります。あとからまた登録できます。", ok: "外す" });
    if (yes) store.updateVtuber(v.id, { icon: undefined }).then(reload).catch(fail);
  };
  $("#btn-delete").onclick = () => deleteVtuber(v).catch(fail);
  $("#btn-add-folder").onclick = () => addFolder(v).catch(fail);

  if (!state.folder) return;

  // 画像の追加 (ボタン)
  const fileInput = $("#file-input");
  $("#btn-upload").onclick = openUploadDialog; // 画像とリンクを選んでから追加
  fileInput.onchange = () => upload(fileInput.files);

  // 画像の追加 (ドラッグ＆ドロップ)
  const dz = $("#dropzone");
  dz.ondragover = (e) => { e.preventDefault(); dz.classList.add("over"); };
  dz.ondragleave = () => dz.classList.remove("over");
  dz.ondrop = (e) => { e.preventDefault(); dz.classList.remove("over"); upload(e.dataTransfer.files); };

  $("#btn-rename-folder").onclick = () => renameFolder(v).catch(fail);
  $("#btn-folder-left").onclick = () => moveFolder(v, -1).catch(fail);
  $("#btn-folder-right").onclick = () => moveFolder(v, 1).catch(fail);
  $("#btn-delete-folder").onclick = () => deleteFolder(v).catch(fail);

  // 画像を押すと拡大表示
  document.querySelectorAll("[data-open]").forEach((img) => (img.onclick = () => { if (!thumbDrag.justDropped) openLightbox(img.dataset.open).catch(fail); }));
  // 画像をドラッグして並べ替え (スマホは長押ししてから動かす)
  document.querySelectorAll("[data-thumb]").forEach((el) => {
    el.addEventListener("pointerdown", (e) => startThumbDrag(e, el));
    // スマホの長押しで出るメニュー (画像を保存 など) は、並べ替えのじゃまになるので出さない
    el.addEventListener("contextmenu", (e) => { if (thumbDrag.timer || thumbDrag.active) e.preventDefault(); });
  });
  // 画像の削除
  document.querySelectorAll("[data-del]").forEach((b) => (b.onclick = () => deleteImage(b.dataset.del).catch(fail)));
}

// お知らせの名前を押すとその Vtuber を開く
function bindBannerEvents() {
  document.querySelectorAll("[data-select]").forEach((b) => (b.onclick = () => select(b.dataset.select)));
  // 今日の予定 → カレンダーの今日
  document.querySelectorAll("[data-open-cal]").forEach((b) => (b.onclick = () => openCalendar()));
  // 「バックアップする」→ 設定画面を開く
  const nb = $("#btn-notice-backup");
  if (nb) nb.onclick = () => $("#btn-fields").click();
}

// ------------------------------------------------------------
// リンク
// ------------------------------------------------------------
// http:// か https:// で始まる正しい URL だけ使う (危ないリンクを防ぐ)
function safeUrl(url) {
  try {
    return /^https?:$/.test(new URL(url).protocol);
  } catch {
    return false;
  }
}

// 名前が空のリンクは URL からサービス名を付ける
function linkLabel(url) {
  const host = new URL(url).hostname.replace(/^www\./, "");
  const known = [
    [/youtube\.com|youtu\.be/, "YouTube"], [/(^|\.)x\.com|twitter\.com/, "X"], [/twitch\.tv/, "Twitch"],
    [/booth\.pm/, "BOOTH"], [/fanbox\.cc/, "FANBOX"], [/pixiv\.net/, "pixiv"], [/tiktok\.com/, "TikTok"],
    [/instagram\.com/, "Instagram"], [/bsky\.app/, "Bluesky"], [/marshmallow-qa\.com/, "マシュマロ"],
  ];
  const hit = known.find(([re]) => re.test(host));
  return hit ? hit[1] : host;
}

// ------------------------------------------------------------
// X (旧 Twitter) に投稿
// ------------------------------------------------------------
// テンプレートの {項目名} を、その Vtuber の登録内容に置き換える
function buildPostText(v, tpl) {
  const text = tpl.replace(/\{([^{}]+)\}/g, (all, label) => {
    const f = state.fields.find((x) => x.label === label.trim());
    if (!f) return all; // 無い項目名はそのまま残す
    if (hiddenOf(v).has(f.id)) return ""; // この推しで非表示にしている項目は入れない
    return splitValue(v.values[f.id] || "").join(" ");
  });
  return text.trim();
}

// テンプレートで使っている項目のうち、この Vtuber で未登録のもの (項目名の一覧)
function missingPostFields(v, tpl) {
  return [...tpl.matchAll(/\{([^{}]+)\}/g)]
    .map((m) => m[1].trim())
    .filter((label) => {
      const f = state.fields.find((x) => x.label === label);
      return f && !hiddenOf(v).has(f.id) && !(v.values[f.id] || "").trim();
    });
}

// 「𝕏 で投稿」: テンプレートが 1 つならすぐ投稿画面へ、2 つ以上なら選ぶ画面を出す
function openPost(v) {
  const list = state.postTemplates.filter((t) => t.text.trim());
  if (!list.length) return toast("投稿テンプレートが空です。「⚙ 設定」で設定してください");
  if (list.length === 1) return postWith(v, list[0].text);
  // 選ぶ画面: それぞれのボタンに、この推しの内容を当てはめた文章を出す
  $("#tpl-pick").innerHTML = list.map((t, i) => {
    const text = buildPostText(v, t.text);
    return `<button type="button" class="tpl-option" data-i="${i}"><b>${esc(t.name)}</b>` +
      `<span>${text ? esc(text) : "（この推しでは入る内容がありません）"}</span></button>`;
  }).join("");
  // 押したらすぐ投稿画面を開く (ブラウザに止められないよう、押した流れのまま開く)
  $("#tpl-pick").querySelectorAll(".tpl-option").forEach((b) => (b.onclick = () => {
    $("#dlg-tpl").close();
    postWith(v, list[+b.dataset.i].text);
  }));
  $("#dlg-tpl").showModal();
}

// 選んだテンプレートで X の投稿画面を開く
function postWith(v, tpl) {
  const text = buildPostText(v, tpl);
  const missing = missingPostFields(v, tpl);
  const names = missing.map((l) => `「${l}」`).join("");
  // 当てはめた結果が空 = 使っている項目がこの人では未登録
  if (!text) return toast(missing.length ? `${names}が未登録です。「編集」から登録してください`
    : "投稿テンプレートで使っている項目が、この推しでは非表示になっています");
  // 一部だけ未登録なら、知らせてから投稿画面を開く
  if (missing.length) toast(`${names}が未登録のまま投稿画面を開きます`);
  // X の投稿画面を開く (スマホでは X アプリが開く)
  window.open("https://x.com/intent/tweet?text=" + encodeURIComponent(text), "_blank", "noopener");
}

// ------------------------------------------------------------
// Vtuber の選択・削除
// ------------------------------------------------------------
function select(id) {
  state.view = null; // カレンダーを閉じる
  state.backToCal = null; // 「カレンダーに戻る」も消す (カレンダーから来たときは、このあとで入れ直す)
  state.selectedId = id;
  const v = current();
  // 最初のフォルダ (例: 通常衣装) を自動で開く
  state.folder = v && v.folders && v.folders.length ? v.folders[0] : null;
  // 前の Vtuber のサムネイル URL を片付けてから、画像を読み込む
  thumbUrls.forEach((url) => URL.revokeObjectURL(url));
  thumbUrls.clear();
  state.images = [];
  render();
  loadImages().then(renderDetail).catch(fail);
  // 画面の一番上に戻す
  window.scrollTo({ top: 0 });
}

async function deleteVtuber(v) {
  const hasEvents = state.events.some((e) => e.vtuberId === v.id);
  if (!(await askConfirm({ title: `「${titleOf(v)}」を削除しますか？`, body: `登録した内容と、保存した画像${hasEvents ? "・カレンダーの予定" : ""}がすべて削除されます。元に戻せません。`, ok: "削除する", danger: true }))) return;
  await store.deleteVtuber(v.id);
  // この推しの予定も消す
  if (hasEvents) await store.saveSettings({ events: state.events.filter((e) => e.vtuberId !== v.id) });
  select(null);
  await reload();
  toast("削除しました");
}

// ------------------------------------------------------------
// フォルダの操作
// ------------------------------------------------------------
// フォルダ名をきれいにする (前後の空白を消す)。使えないときは null
function cleanFolderName(name, folders) {
  name = (name || "").trim();
  if (!name) return null;
  if (folders.includes(name)) {
    toast("同じ名前のフォルダがすでにあります");
    return null;
  }
  return name;
}

async function addFolder(v) {
  const input = await askText({ title: "フォルダを追加", label: "フォルダ名", body: "例: 通常衣装、新衣装、ラフ資料", ok: "追加する" });
  const name = cleanFolderName(input, v.folders || []);
  if (!name) return;
  state.folder = name;
  await store.updateVtuber(v.id, { folders: [...(v.folders || []), name] });
  await reload();
}

// 選んでいるフォルダを左 (d = -1) か右 (d = 1) に 1 つ動かす
async function moveFolder(v, d) {
  const folders = [...(v.folders || [])];
  const i = folders.indexOf(state.folder), j = i + d;
  if (i < 0 || j < 0 || j >= folders.length) return;
  [folders[i], folders[j]] = [folders[j], folders[i]];
  await store.updateVtuber(v.id, { folders });
  await reload();
}

async function renameFolder(v) {
  const old = state.folder;
  const input = await askText({ title: "フォルダ名を変更", label: "新しいフォルダ名", value: old, body: "同じ名前のフォルダは作れません。", ok: "変更する" });
  if (input === null || input.trim() === old) return; // やめた・名前が同じときは何もしない
  const name = cleanFolderName(input, v.folders);
  if (!name) return;
  // フォルダ名の一覧と、そのフォルダの画像すべての folder を書き換える
  const ids = state.images.filter((i) => i.folder === old).map((i) => i.id);
  state.folder = name;
  await store.updateImages(ids, { folder: name });
  await store.updateVtuber(v.id, { folders: v.folders.map((f) => (f === old ? name : f)) });
  await reload();
}

async function deleteFolder(v) {
  const name = state.folder;
  const count = state.images.filter((i) => i.folder === name).length;
  const yes = await askConfirm({
    title: `フォルダ「${name}」を削除しますか？`,
    body: count ? `中の画像 ${count} 枚もすべて削除されます。元に戻せません。` : "このフォルダは空です。",
    ok: "削除する", danger: true,
  });
  if (!yes) return;
  const ids = state.images.filter((i) => i.folder === name).map((i) => i.id);
  const rest = v.folders.filter((f) => f !== name);
  state.folder = rest[0] || null;
  await store.deleteImages(ids);
  await store.updateVtuber(v.id, { folders: rest });
  await reload();
}

// ------------------------------------------------------------
// アイコン
// ------------------------------------------------------------
// アイコンが登録されているか (中身が JPEG の画像データかも確認)
const hasIcon = (v) => typeof v.icon === "string" && v.icon.startsWith("data:image/jpeg;base64,");

// 一覧などで使う丸いアイコン。未登録なら名前の 1 文字目を表示
function avatarHtml(v, cls) {
  if (hasIcon(v)) return `<img class="${cls}" src="${esc(v.icon)}" alt="">`;
  const first = [...titleOf(v)][0] || "?";
  return `<span class="${cls} no-icon">${esc(first)}</span>`;
}

// 画像の真ん中を正方形に切り抜いて小さい JPEG にし、Vtuber の情報と一緒に保存
// (240px 四方・20KB 前後なので、一覧を開くときも軽い)
async function setIcon(v, file) {
  const bitmap = await createImageBitmap(file);
  const side = Math.min(bitmap.width, bitmap.height);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 240;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff"; // 透明な部分は白にする
  ctx.fillRect(0, 0, 240, 240);
  ctx.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, 240, 240);
  bitmap.close();
  await store.updateVtuber(v.id, { icon: canvas.toDataURL("image/jpeg", 0.85) });
  await reload();
  toast("アイコンを保存しました");
}

// ------------------------------------------------------------
// 画像の圧縮・保存・表示・削除
// ------------------------------------------------------------
// 一覧用の小さい画像 (長い辺 360px の JPEG) を作る
async function makeThumb(bitmap) {
  const scale = Math.min(1, 360 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff"; // 透明な部分は白にする (JPEG は透明にできないため)
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.75));
}

// 画像の拡張子 (保存・ダウンロード用)
const extOf = (type) => ({ "image/png": "png", "image/gif": "gif", "image/webp": "webp", "image/bmp": "bmp" }[type] || "jpg");

// 「画像を追加」のダイアログ (画像を選ぶ + リンク)
let uploadFiles = []; // ダイアログで選んだ画像
function openUploadDialog() {
  uploadFiles = [];
  $("#up-file").value = "";
  $("#up-url").value = "";
  showUploadFiles();
  checkUploadForm();
  $("#dlg-upload").returnValue = "";
  $("#dlg-upload").showModal();
}
// 選んだ画像の小さいプレビューと枚数
function showUploadFiles() {
  const box = $("#up-previews");
  box.querySelectorAll("img").forEach((i) => URL.revokeObjectURL(i.src));
  box.innerHTML = uploadFiles.map((f) => `<img src="${URL.createObjectURL(f)}" alt="">`).join("");
  $("#up-count").textContent = uploadFiles.length ? `${uploadFiles.length} 枚選んでいます` : "";
  $("#up-pick").textContent = uploadFiles.length ? "選び直す" : "画像を選ぶ";
}
// 画像を選ぶまで「追加」は押せない。リンクは https:// などで始まるものだけ
function checkUploadForm() {
  const u = $("#up-url").value.trim();
  $("#up-url").setCustomValidity(u && !safeUrl(u) ? "https:// で始まる URL を入れてください" : "");
  $("#up-ok").disabled = !uploadFiles.length;
}
$("#up-pick").onclick = () => $("#up-file").click();
$("#up-file").addEventListener("change", () => {
  uploadFiles = [...$("#up-file").files].filter((f) => f.type.startsWith("image/"));
  showUploadFiles();
  checkUploadForm();
});
$("#up-url").addEventListener("input", checkUploadForm);
$("#dlg-upload").addEventListener("close", () => {
  const files = uploadFiles;
  uploadFiles = [];
  showUploadFiles(); // プレビューの URL を片付ける
  if ($("#dlg-upload").returnValue !== "ok" || !files.length) return;
  upload(files, $("#up-url").value.trim());
});

let uploading = false;
async function upload(fileList, url = "") {
  const v = current();
  const folder = state.folder;
  const files = [...(fileList || [])].filter((f) => f.type.startsWith("image/"));
  if (!v || !folder || !files.length) return;
  if (uploading) return toast("保存中です。少し待ってください");
  uploading = true;
  let done = 0;
  let skipped = 0; // 開けなかった画像の数
  try {
    for (const file of files) {
      toast(`保存中… (${done + 1}/${files.length})`);
      // 元の画像はそのまま保存し、一覧用の小さい画像だけ作る
      // (このブラウザで開けない形式の画像は飛ばして、残りの画像の保存を続ける)
      const bitmap = await createImageBitmap(file).catch(() => null);
      if (!bitmap) {
        skipped++;
        continue;
      }
      const thumb = await makeThumb(bitmap);
      const { width, height } = bitmap;
      bitmap.close();
      // 貼り付けた画像は名前が "image.png" になるので日時を付ける
      const base = file.name && file.name !== "image.png" ? file.name.replace(/\.[^.]+$/, "") : `paste_${Date.now()}`;
      await store.addImage({
        id: newId(), vtuberId: v.id, folder, name: `${base}.${extOf(file.type)}`, type: file.type,
        thumb, width, height, createdAt: Date.now(), order: nextOrder(), ...(url ? { url } : {}), // order: 最後 (右端) に入れる
      }, file);
      done++;
    }
    toast(`${done} 枚保存しました` + (skipped ? ` (${skipped} 枚はこのブラウザで開けない形式のため保存できませんでした)` : ""));
  } catch (e) {
    // 端末の空き容量が足りないとき
    if (e && e.name === "QuotaExceededError") e = new Error("端末の空き容量が足りません");
    fail(e);
  } finally {
    uploading = false;
    await reload();
  }
}

// Ctrl+V で画像を貼り付けたとき
document.addEventListener("paste", (e) => {
  if (document.querySelector("dialog[open]")) return; // ダイアログ入力中は無視
  const files = [...e.clipboardData.files].filter((f) => f.type.startsWith("image/"));
  if (files.length) upload(files);
});

async function deleteImage(id) {
  const img = state.images.find((i) => i.id === id);
  if (!img) return;
  const yes = await askConfirm({
    title: "この画像を削除しますか？",
    body: `<img class="ask-thumb" src="${thumbUrl(img)}" alt="">元に戻せません。`,
    ok: "削除する", danger: true,
  });
  if (!yes) return;
  await store.deleteImages([id]);
  await reload();
}

// ------------------------------------------------------------
// 画像の並べ替え (ドラッグ)
//  - PC: マウスでつかんで動かす (少し動かすと始まる。動かさずに離すと今までどおり拡大表示)
//  - スマホ: 長押し (0.35 秒) してから動かす (すぐ動かすと、今までどおり画面のスクロール)
//  - 動かしている間は、元の画像を薄くして、離したときに入る場所へ移していく
// ------------------------------------------------------------
const thumbDrag = { el: null, ghost: null, startX: 0, startY: 0, timer: null, active: false, pointerId: null, justDropped: false, scrollTimer: null, lastX: 0, lastY: 0 };
function startThumbDrag(e, el) {
  if (e.button !== 0 || e.target.closest(".del")) return; // 左クリック (または指) だけ。✕ ボタンは除く
  const d = thumbDrag;
  cancelThumbDrag();
  Object.assign(d, { el, startX: e.clientX, startY: e.clientY, lastX: e.clientX, lastY: e.clientY, pointerId: e.pointerId, active: false });
  // 指のときは長押しで始める
  if (e.pointerType !== "mouse") d.timer = setTimeout(() => beginThumbDrag(), 350);
  document.addEventListener("pointermove", moveThumbDrag);
  document.addEventListener("pointerup", endThumbDrag);
  document.addEventListener("pointercancel", cancelThumbDrag);
}
function beginThumbDrag() {
  const d = thumbDrag;
  d.timer = null;
  if (!d.el) return;
  d.active = true;
  const r = d.el.getBoundingClientRect();
  // 指やマウスについてくる半透明のコピー
  d.ghost = d.el.cloneNode(true);
  d.ghost.classList.add("thumb-ghost");
  Object.assign(d.ghost.style, { width: r.width + "px", left: r.left + "px", top: r.top + "px" });
  d.ghost.dataset.dx = d.lastX - r.left;
  d.ghost.dataset.dy = d.lastY - r.top;
  document.body.appendChild(d.ghost);
  d.el.classList.add("thumb-dragging");
  document.body.classList.add("thumb-sorting");
  if (navigator.vibrate) navigator.vibrate(15); // 長押しで持ち上がったことを、ぶるっと知らせる (対応している端末だけ)
  // 画面の端に近づいたら自動でスクロール
  d.scrollTimer = setInterval(() => {
    const edge = 70, y = d.lastY;
    if (y < edge) window.scrollBy(0, -12);
    else if (y > innerHeight - edge) window.scrollBy(0, 12);
    else return;
    placeThumb();
  }, 16);
  moveGhost();
}
// 動かしている途中 (始まる前に指が動いたらスクロールなので取りやめ)
function moveThumbDrag(e) {
  const d = thumbDrag;
  if (e.pointerId !== d.pointerId) return;
  d.lastX = e.clientX; d.lastY = e.clientY;
  const moved = Math.hypot(e.clientX - d.startX, e.clientY - d.startY);
  if (!d.active) {
    if (e.pointerType === "mouse" && moved > 6) beginThumbDrag();
    else if (e.pointerType !== "mouse" && moved > 10) return cancelThumbDrag();
    if (!d.active) return;
  }
  e.preventDefault();
  moveGhost();
  placeThumb();
}
function moveGhost() {
  const g = thumbDrag.ghost;
  if (g) Object.assign(g.style, { left: thumbDrag.lastX - g.dataset.dx + "px", top: thumbDrag.lastY - g.dataset.dy + "px" });
}
// 指の位置に一番近い画像の前 (左半分なら) か後ろ (右半分なら) に、動かしている画像を入れる
function placeThumb() {
  const d = thumbDrag, grid = d.el && d.el.parentElement;
  if (!grid) return;
  // 指が、動かしている画像の今の場所に重なっているあいだは動かさない (行ったり来たりしないように)
  const own = d.el.getBoundingClientRect();
  if (d.lastX >= own.left && d.lastX <= own.right && d.lastY >= own.top && d.lastY <= own.bottom) return;
  let best = null, bestDist = Infinity;
  for (const t of grid.querySelectorAll("[data-thumb]")) {
    if (t === d.el) continue;
    const r = t.getBoundingClientRect();
    const dist = Math.hypot(d.lastX - (r.left + r.width / 2), d.lastY - (r.top + r.height / 2));
    if (dist < bestDist) { bestDist = dist; best = { t, r }; }
  }
  if (!best) return;
  const after = d.lastX > best.r.left + best.r.width / 2;
  const ref = after ? best.t.nextElementSibling : best.t;
  if (ref !== d.el) grid.insertBefore(d.el, ref); // (ref が無いときは一番最後へ)
}
// 離したとき: 並びが変わっていれば保存
function endThumbDrag(e) {
  const d = thumbDrag;
  if (e.pointerId !== d.pointerId) return;
  const was = d.active, grid = d.el && d.el.parentElement;
  const before = state.images.filter((i) => i.folder === state.folder).map((i) => i.id).join();
  const ids = grid ? [...grid.querySelectorAll("[data-thumb]")].map((t) => t.dataset.thumb) : [];
  cancelThumbDrag();
  if (!was) return;
  // 離した直後の「クリック」で拡大表示が開かないようにする
  d.justDropped = true;
  setTimeout(() => (d.justDropped = false), 0);
  if (ids.join() !== before) {
    saveImageOrder(ids);
    toast("並び順を保存しました");
  }
}
function cancelThumbDrag() {
  const d = thumbDrag;
  clearTimeout(d.timer); clearInterval(d.scrollTimer);
  if (d.ghost) d.ghost.remove();
  if (d.el) d.el.classList.remove("thumb-dragging");
  document.body.classList.remove("thumb-sorting");
  Object.assign(d, { el: null, ghost: null, timer: null, scrollTimer: null, active: false, pointerId: null });
  document.removeEventListener("pointermove", moveThumbDrag);
  document.removeEventListener("pointerup", endThumbDrag);
  document.removeEventListener("pointercancel", cancelThumbDrag);
}
// 長押しで動かしている間は、指を動かしても画面がスクロールしないようにする
document.addEventListener("touchmove", (e) => { if (thumbDrag.active) e.preventDefault(); }, { passive: false });

// ------------------------------------------------------------
// 拡大表示 (お絵描き用の確認機能・スポイト・ひとことメモ付き)
// ------------------------------------------------------------
const lb = {
  id: null,        // 表示中の画像の ID
  url: null,       // 画像本体の表示用 URL
  canvas: null,    // スポイト用に画像を描いておくキャンバス
  scale: 1,        // ズーム倍率
  x: 0, y: 0,      // ずらした量 (ズーム中にドラッグで移動)
  flip: false,     // 左右反転
  gray: false,     // 白黒表示
  picking: false,  // スポイトモード
  picked: null,    // スポイトで拾った色
};

async function openLightbox(id) {
  const img = state.images.find((i) => i.id === id);
  Object.assign(lb, { id, canvas: null, scale: 1, x: 0, y: 0, picked: null });
  $("#lightbox-img").src = thumbUrl(img); // 読み込みが終わるまではサムネイルを表示
  $("#lightbox-download").removeAttribute("href");
  $("#lb-memo").value = img.memo || "";
  showLightboxUrl(img.url || "");
  $("#lb-pick").hidden = true;
  applyView();
  $("#lightbox").hidden = false;
  const blob = await store.getImageBlob(id);
  if (!blob || $("#lightbox").hidden || lb.id !== id) return;
  if (lb.url) URL.revokeObjectURL(lb.url);
  lb.url = URL.createObjectURL(blob);
  $("#lightbox-img").src = lb.url;
  $("#lightbox-download").href = lb.url;
  $("#lightbox-download").download = img.name;
  // スポイト用に、元の大きさのままキャンバスに描いておく
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement("canvas");
  // iPhone の Safari はキャンバスの大きさに上限 (約 1,670 万画素) があるので、超える画像は縮小して描く
  // (スポイトは画像の中の「割合」で位置を決めるので、縮小しても同じ場所の色を拾える)
  const scale = Math.min(1, Math.sqrt(16_000_000 / (bitmap.width * bitmap.height)));
  canvas.width = Math.max(1, Math.floor(bitmap.width * scale));
  canvas.height = Math.max(1, Math.floor(bitmap.height * scale));
  canvas.getContext("2d", { willReadFrequently: true }).drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  if (lb.id === id) lb.canvas = canvas;
}

function closeLightbox() {
  if ($("#lightbox").hidden) return;
  // 入力中のメモがあれば、閉じる前に保存する (入力欄から離れると保存される)
  if (document.activeElement === $("#lb-memo")) $("#lb-memo").blur();
  $("#lightbox").hidden = true;
  lb.id = null;
}

// ズーム・反転・白黒を画像に反映し、ボタンの ON/OFF 表示も更新
function applyView() {
  if (lb.scale <= 1) Object.assign(lb, { scale: 1, x: 0, y: 0 }); // 等倍に戻ったら位置も戻す
  const img = $("#lightbox-img");
  img.style.transform = `translate(${lb.x}px, ${lb.y}px) scale(${lb.scale}) scaleX(${lb.flip ? -1 : 1})`;
  img.style.filter = lb.gray ? "grayscale(1)" : "";
  $("#lb-flip").classList.toggle("on", lb.flip);
  $("#lb-gray").classList.toggle("on", lb.gray);
  $("#lb-picker").classList.toggle("on", lb.picking);
  $("#lightbox").classList.toggle("picking", lb.picking);
  $("#lb-zoom-label").textContent = `${Math.round(lb.scale * 100)}%`;
}

const zoomTo = (s) => {
  lb.scale = Math.min(8, Math.max(1, s)); // 1 倍〜8 倍
  applyView();
};

$("#lb-flip").onclick = () => { lb.flip = !lb.flip; applyView(); };
$("#lb-gray").onclick = () => { lb.gray = !lb.gray; applyView(); };
$("#lb-picker").onclick = () => {
  lb.picking = !lb.picking;
  if (lb.picking) toast("色を拾いたいところを押してください");
  applyView();
};
$("#lb-zoom-in").onclick = () => zoomTo(lb.scale * 1.5);
$("#lb-zoom-out").onclick = () => zoomTo(lb.scale / 1.5);
$("#lb-zoom-label").onclick = () => zoomTo(1);
$("#lightbox-close").onclick = closeLightbox;
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeLightbox(); });

// マウスホイールでズーム
$("#lb-stage").addEventListener("wheel", (e) => {
  e.preventDefault();
  zoomTo(lb.scale * (e.deltaY < 0 ? 1.15 : 1 / 1.15));
}, { passive: false });

// 指・マウスの操作: ドラッグで移動、2 本指でズーム、タップでスポイト or 閉じる
const pointers = new Map();
let gesture = null;
const stage = $("#lb-stage");
const dist = () => { const [a, b] = [...pointers.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };

stage.addEventListener("pointerdown", (e) => {
  stage.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  gesture = pointers.size === 2
    ? { pinch: true, startDist: dist(), startScale: lb.scale, moved: true }
    : { pinch: false, moved: false, sx: e.clientX, sy: e.clientY };
});
stage.addEventListener("pointermove", (e) => {
  const p = pointers.get(e.pointerId);
  if (!p || !gesture) return;
  const dx = e.clientX - p.x, dy = e.clientY - p.y;
  p.x = e.clientX;
  p.y = e.clientY;
  if (gesture.pinch && pointers.size === 2) {
    zoomTo(gesture.startScale * (dist() / gesture.startDist));
  } else if (!gesture.pinch) {
    if (Math.hypot(e.clientX - gesture.sx, e.clientY - gesture.sy) > 6) gesture.moved = true;
    if (gesture.moved && lb.scale > 1) {
      lb.x += dx;
      lb.y += dy;
      applyView();
    }
  }
});
const endPointer = (e) => {
  if (!pointers.delete(e.pointerId)) return;
  if (gesture && !gesture.moved && pointers.size === 0 && e.type === "pointerup") {
    // 押した位置が画像の上かどうかを座標で判定する
    // (指の動きを追うため、イベントの対象はいつも stage になっている)
    const r = $("#lightbox-img").getBoundingClientRect();
    const onImage = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
    if (onImage) {
      if (lb.picking) pickColor(e);
    } else {
      closeLightbox(); // 画像の外側を押したら閉じる
    }
  }
  if (pointers.size === 0) gesture = null;
};
stage.addEventListener("pointerup", endPointer);
stage.addEventListener("pointercancel", endPointer);

// スポイト: 押した場所の色 (まわり 3×3 ピクセルの平均) を拾う
function pickColor(e) {
  if (!lb.canvas) return toast("画像を読み込み中です。少し待ってください");
  const rect = $("#lightbox-img").getBoundingClientRect();
  let rx = (e.clientX - rect.left) / rect.width;
  const ry = (e.clientY - rect.top) / rect.height;
  if (lb.flip) rx = 1 - rx; // 反転表示中は左右を戻して計算
  const { width: cw, height: ch } = lb.canvas;
  const px = Math.floor(rx * cw), py = Math.floor(ry * ch);
  // まわり 3×3 を画像の内側に収める (端を押したときに外側の黒が混ざらないように)
  const w = Math.min(3, cw), h = Math.min(3, ch);
  const x0 = Math.min(Math.max(0, px - 1), cw - w), y0 = Math.min(Math.max(0, py - 1), ch - h);
  const data = lb.canvas.getContext("2d").getImageData(x0, y0, w, h).data;
  let r = 0, g = 0, b = 0, n = 0;
  for (let i = 0; i < data.length; i += 4) { r += data[i]; g += data[i + 1]; b += data[i + 2]; n++; }
  const hex = "#" + [r, g, b].map((c) => Math.round(c / n).toString(16).padStart(2, "0")).join("");
  lb.picked = hex;
  $("#lb-pick-color").style.background = hex;
  $("#lb-pick-hex").textContent = hex.toUpperCase();
  // 登録先 (色の項目) の選択肢
  $("#lb-pick-field").innerHTML = state.colorFields.map((f) => `<option value="${esc(f.id)}">${esc(f.label)}</option>`).join("");
  $("#lb-pick").hidden = false;
}

$("#lb-pick-copy").onclick = () => lb.picked && copy(lb.picked.toUpperCase()); // 表示と同じ大文字でコピー
$("#lb-pick-add").onclick = () => {
  const v = current();
  const fid = $("#lb-pick-field").value;
  if (!v || !fid || !lb.picked) return;
  const list = ((v.colors || {})[fid] || []).filter(isHex);
  if (list.includes(lb.picked)) return toast("その色はもう登録されています");
  const label = state.colorFields.find((f) => f.id === fid)?.label;
  store.updateVtuber(v.id, { colors: { ...(v.colors || {}), [fid]: [...list, lb.picked] } })
    .then(reload)
    .then(() => toast(`「${label}」に ${lb.picked.toUpperCase()} を登録しました`))
    .catch(fail);
};

// ひとことメモ (入力欄から離れたとき・Enter で保存)
$("#lb-memo").addEventListener("change", () => {
  const id = lb.id;
  if (!id) return;
  store.updateImages([id], { memo: $("#lb-memo").value.trim() })
    .then(reload)
    .then(() => toast("メモを保存しました"))
    .catch(fail);
});
$("#lb-memo").addEventListener("keydown", (e) => { if (e.key === "Enter") e.target.blur(); });

// リンク (入力欄から離れたとき・Enter で保存。入っていれば「🔗 開く」を出す)
function showLightboxUrl(url) {
  const ok = !!url && safeUrl(url);
  $("#lb-url").value = ok ? url : "";
  $("#lb-url-open").hidden = !ok;
  if (ok) $("#lb-url-open").href = url;
  else $("#lb-url-open").removeAttribute("href");
}
$("#lb-url").addEventListener("change", () => {
  const id = lb.id, url = $("#lb-url").value.trim();
  if (!id) return;
  if (url && !safeUrl(url)) return toast("https:// で始まる URL を入れてください");
  showLightboxUrl(url);
  store.updateImages([id], { url })
    .then(reload)
    .then(() => toast(url ? "リンクを保存しました" : "リンクを消しました"))
    .catch(fail);
});
$("#lb-url").addEventListener("keydown", (e) => { if (e.key === "Enter") e.target.blur(); });

// ------------------------------------------------------------
// Vtuber の追加・編集ダイアログ
// ------------------------------------------------------------
// 色の入力 1 行分 (カラーピッカー + カラーコード + 削除ボタン)
const colorRowHtml = (hex) => `
  <div class="color-row">
    <input type="color" value="${hex}">
    <input type="text" class="hex" value="${hex}" maxlength="7" spellcheck="false">
    <span class="rgb">${rgbText(hex)}</span>
    <button type="button" class="rm" title="この色を削除">✕</button>
  </div>`;

// リンクの入力 1 行分 (名前 + URL + 削除ボタン)
const linkRowHtml = (l = {}) => `
  <div class="link-row">
    <input type="text" class="link-label" value="${esc(l.label || "")}" placeholder="名前 (例: YouTube)">
    <input type="text" inputmode="url" autocapitalize="off" class="link-url" value="${esc(l.url || "")}" placeholder="https://…" spellcheck="false">
    <button type="button" class="rm" title="このリンクを削除">✕</button>
  </div>`;

// 月・日の選択肢 (選んでいる値に印を付ける)
const options = (max, selected, unit) =>
  `<option value="">--</option>` +
  Array.from({ length: max }, (_, i) => i + 1)
    .map((n) => `<option value="${n}" ${n === +selected ? "selected" : ""}>${n}${unit}</option>`).join("");

function openVtuberDialog(v) {
  // 登録項目がまだ読み込まれていないときは待ってもらう
  if (!state.fields.length) return toast("読み込み中です。少し待ってください");
  state.editingId = v ? v.id : null;
  $("#dlg-vtuber-title").textContent = v ? "推しを編集" : "推しを追加";
  // この推しで非表示にしている項目
  const hidden = v ? hiddenOf(v) : new Set();
  // 「非表示」ボタン (押すと「この推しでは表示しない」を切り替える)
  const hideBtn = (id) => `<button type="button" class="hide-toggle" data-hide-id="${esc(id)}" aria-pressed="${hidden.has(id)}">${hidden.has(id) ? "表示する" : "非表示"}</button>`;
  // 登録項目の数だけ入力欄を作る (改行で複数登録できるよう textarea にする)
  // 一番上の項目は一覧の「見出し」なので、非表示にはできない
  const texts = state.fields.map((f, i) =>
    `<div class="field-edit ${hidden.has(f.id) ? "is-hidden" : ""}">` +
    `<label>${esc(f.label)}<textarea data-field="${esc(f.id)}" rows="1">${esc((v && v.values[f.id]) || "")}</textarea></label>` +
    (i ? hideBtn(f.id) : "") + `</div>`
  ).join("") + `<p class="hint">改行すると別々にコピーできるチップになります。「#タグA #タグB」のように # 付きで並べても分かれます。</p>` +
    // メモ (自由に書ける。チップにはならず、コピーもされない)
    `<label>メモ<textarea id="memo-input" rows="3" data-min-rows="3" placeholder="推しについてのメモ (押してもコピーされません)">${esc(v ? memoOf(v) : "")}</textarea></label>`;
  // カラー項目 (髪の色・目の色など)。1 つの項目に何色でも登録できる
  const colors = state.colorFields.map((f) => {
    const list = ((v && v.colors && v.colors[f.id]) || []).filter(isHex);
    return `
      <div class="color-edit field-edit ${hidden.has(f.id) ? "is-hidden" : ""}" data-color-field="${esc(f.id)}">
        <span class="color-label">${esc(f.label)}</span>${hideBtn(f.id)}
        <div class="color-list">${list.map(colorRowHtml).join("")}</div>
        <button type="button" class="add-color">＋ 色を追加</button>
      </div>`;
  }).join("");
  // 誕生日と日付の項目 (年は入れなくても OK、月と日を選ぶ)
  const dateEdit = (label, x, attr, hideId) => `
    <div class="color-edit field-edit ${hideId && hidden.has(hideId) ? "is-hidden" : ""}" ${attr}>
      <span class="color-label">${esc(label)}</span>${hideId ? hideBtn(hideId) : ""}
      <div class="bday-edit">
        <input type="text" class="date-y" inputmode="numeric" maxlength="4" placeholder="年 (なくてもOK)" value="${isDate(x) && x.y ? x.y : ""}">
        <select class="date-m">${options(12, isDate(x) ? x.m : 0, "月")}</select>
        <select class="date-d">${options(31, isDate(x) ? x.d : 0, "日")}</select>
      </div>
      ${hideId ? `<label class="countdown-check"><input type="checkbox" class="date-cd" data-cd-id="${esc(hideId)}" ${v && countdownOf(v).has(hideId) ? "checked" : ""}> 1 か月前からカウントダウン</label>` : ""}
    </div>`;
  const birthday = dateEdit("誕生日", v && v.birthday, 'id="bday-edit"').replace(/<\/div>\s*$/,
    `<label class="countdown-check"><input type="checkbox" id="bday-cd" ${v && v.birthdayCountdown === false ? "" : "checked"}> 1 か月前からカウントダウン</label>
    </div>`);
  const dates = state.dateFields.map((f) => dateEdit(f.label, v && v.dates && v.dates[f.id], `data-date-field="${esc(f.id)}"`, f.id)).join("");
  // リンク (いくつでも登録できる)
  const links = `
    <div class="color-edit">
      <span class="color-label">リンク</span>
      <div class="link-list">${((v && v.links) || []).map(linkRowHtml).join("")}</div>
      <button type="button" class="add-link">＋ リンクを追加</button>
    </div>`;
  $("#vtuber-inputs").innerHTML = texts + colors + birthday + dates + links;
  document.querySelectorAll("#vtuber-inputs textarea").forEach(fitTextarea);
  $("#dlg-vtuber").returnValue = "";
  $("#dlg-vtuber").showModal();
}

// 入力欄の高さを行数に合わせる (改行した分だけ広がる)
function fitTextarea(t) {
  t.rows = Math.max(+t.dataset.minRows || 1, t.value.split("\n").length);
}

// 入力されたカラーコードを「#a1b2c3」の形にそろえる (「a1b2c3」「#abc」も OK)。ダメなら null
function normalizeHex(s) {
  let t = (s || "").trim().replace(/^#/, "").toLowerCase();
  if (/^[0-9a-f]{3}$/.test(t)) t = t.split("").map((c) => c + c).join("");
  return /^[0-9a-f]{6}$/.test(t) ? "#" + t : null;
}

// 「#2b3a67」→ [43, 58, 103] (R・G・B の数字 3 つ)
function hexToRgb(hex) {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
}
// 「#2b3a67」→「R 43 G 58 B 103」(編集画面の表示用)
const rgbText = (hex) => hexToRgb(hex).map((n, i) => `${"RGB"[i]} ${n}`).join(" ");

// カラー入力欄の操作 (中身が作り直されても動くよう、親要素でまとめて受け取る)
$("#vtuber-inputs").addEventListener("click", (e) => {
  // 「非表示」⇔「表示する」の切り替え (保存を押すまで反映しない)
  const hb = e.target.closest(".hide-toggle");
  if (hb) {
    const on = hb.getAttribute("aria-pressed") !== "true";
    hb.setAttribute("aria-pressed", on);
    hb.textContent = on ? "表示する" : "非表示";
    hb.closest(".field-edit").classList.toggle("is-hidden", on);
    return;
  }
  if (e.target.classList.contains("add-color")) {
    e.target.previousElementSibling.insertAdjacentHTML("beforeend", colorRowHtml("#cccccc"));
  } else if (e.target.classList.contains("add-link")) {
    e.target.previousElementSibling.insertAdjacentHTML("beforeend", linkRowHtml());
    e.target.previousElementSibling.lastElementChild.querySelector(".link-url").focus();
  } else if (e.target.classList.contains("rm")) {
    e.target.closest(".color-row, .link-row").remove();
  }
});
$("#vtuber-inputs").addEventListener("input", (e) => {
  if (e.target.tagName === "TEXTAREA") return fitTextarea(e.target);
  const row = e.target.closest(".color-row");
  if (!row) return;
  const [picker, text] = row.querySelectorAll("input");
  if (e.target === picker) text.value = picker.value;      // ピッカー → コード
  else {
    const hex = normalizeHex(text.value);                  // コード → ピッカー
    if (hex) picker.value = hex;
  }
  // RGB の表示も合わせる (ピッカーの色は常に正しい形なので、そこから計算)
  row.querySelector(".rgb").textContent = rgbText(picker.value);
});

$("#dlg-vtuber").addEventListener("close", () => {
  if ($("#dlg-vtuber").returnValue !== "ok") return;
  // 入力内容を集める (削除した項目の値は消さずに残しておく)
  const v = state.editingId ? current() : null;
  const values = { ...(v ? v.values : {}) };
  document.querySelectorAll("#vtuber-inputs [data-field]").forEach((t) => (values[t.dataset.field] = t.value.trim()));
  const colors = { ...((v && v.colors) || {}) };
  document.querySelectorAll("#vtuber-inputs [data-color-field]").forEach((box) => {
    colors[box.dataset.colorField] = [...box.querySelectorAll(".hex")]
      .map((t) => normalizeHex(t.value))
      .filter(Boolean);
  });
  // 日付の入力欄 1 つ分を読む (月と日が両方選ばれているときだけ。年は 4 桁の数字のときだけ)
  const readDate = (box) => {
    const m = +box.querySelector(".date-m").value;
    let d = +box.querySelector(".date-d").value;
    const y = box.querySelector(".date-y").value.trim().replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
    if (!m || !d) return null;
    d = Math.min(d, new Date(2000, m, 0).getDate()); // 2000 年はうるう年なので 2/29 は残る
    return /^\d{4}$/.test(y) && +y >= 1 ? { y: +y, m, d } : { m, d };
  };
  const birthday = readDate($("#bday-edit"));
  const birthdayCountdown = $("#bday-cd").checked; // 誕生日のカウントダウン (OFF でも当日は出す)
  const dates = { ...((v && v.dates) || {}) }; // 削除した項目の値は消さずに残しておく
  document.querySelectorAll("#vtuber-inputs [data-date-field]").forEach((box) => {
    const x = readDate(box);
    if (x) dates[box.dataset.dateField] = x;
    else delete dates[box.dataset.dateField];
  });
  // メモ (前後の空白・空行は取る)
  const memo = $("#memo-input").value.trim();
  // この推しで非表示にする項目 (削除した項目の分は残しておく)
  const shown = new Set([...document.querySelectorAll("#vtuber-inputs .hide-toggle")].map((b) => b.dataset.hideId));
  const hidden = [
    ...[...(v ? hiddenOf(v) : [])].filter((id) => !shown.has(id)),
    ...[...document.querySelectorAll('#vtuber-inputs .hide-toggle[aria-pressed="true"]')].map((b) => b.dataset.hideId),
  ];
  // カウントダウンする日付の項目 (削除した項目の分は残しておく)
  const cdBoxes = [...document.querySelectorAll("#vtuber-inputs .date-cd")];
  const cdShown = new Set(cdBoxes.map((c) => c.dataset.cdId));
  const countdown = [
    ...[...(v ? countdownOf(v) : [])].filter((id) => !cdShown.has(id)),
    ...cdBoxes.filter((c) => c.checked).map((c) => c.dataset.cdId),
  ];
  // リンク (URL が正しいものだけ保存。「https://」を付け忘れても補う)
  const links = [...document.querySelectorAll("#vtuber-inputs .link-row")]
    .map((r) => {
      let url = r.querySelector(".link-url").value.trim();
      if (url && !/^https?:\/\//i.test(url)) url = "https://" + url;
      return { label: r.querySelector(".link-label").value.trim(), url };
    })
    .filter((l) => safeUrl(l.url));

  if (v) {
    store.updateVtuber(v.id, { values, memo, colors, birthday, birthdayCountdown, dates, countdown, links, hidden }).then(reload).catch(fail);
  } else {
    const id = newId();
    // 書き込みはまず端末に反映されるので、すぐに選択できる
    store.putVtuber({ id, values, memo, colors, birthday, birthdayCountdown, dates, countdown, links, hidden, folders: [DEFAULT_FOLDER], createdAt: Date.now() })
      .then(loadVtubers)
      .then(() => select(id))
      .catch(fail);
  }
});

$("#btn-add-vtuber").onclick = () => { closeDrawer(); openVtuberDialog(null); };

// ------------------------------------------------------------
// 登録項目の編集ダイアログ (テキスト項目とカラー項目の 2 種類)
// ------------------------------------------------------------
// ダイアログ内で編集中の項目 (保存を押すまで反映しない)
const drafts = { fields: [], colorFields: [], dateFields: [], postTemplates: [] };
// どの一覧をどの <ul> に表示するか
const ROW_LISTS = { fields: "#field-rows", colorFields: "#color-field-rows", dateFields: "#date-field-rows" };

function renderRows(key) {
  const list = drafts[key];
  const ul = $(ROW_LISTS[key]);
  ul.innerHTML = list.map((f, i) => `
    <li>
      <input type="text" value="${esc(f.label)}" data-i="${i}">
      <button type="button" data-up="${i}" title="上へ">↑</button>
      <button type="button" data-down="${i}" title="下へ">↓</button>
      <button type="button" data-remove="${i}" class="danger" title="削除">✕</button>
    </li>`).join("");
  // 入力した文字をすぐ drafts に反映
  ul.querySelectorAll("input").forEach((inp) => (inp.oninput = () => (list[inp.dataset.i].label = inp.value)));
  // 並べ替え
  ul.querySelectorAll("[data-up]").forEach((b) => (b.onclick = () => move(key, +b.dataset.up, -1)));
  ul.querySelectorAll("[data-down]").forEach((b) => (b.onclick = () => move(key, +b.dataset.down, 1)));
  // 削除
  ul.querySelectorAll("[data-remove]").forEach((b) => (b.onclick = async () => {
    const f = list[+b.dataset.remove];
    const yes = await askConfirm({
      title: `項目「${f.label}」を削除しますか？`,
      body: "推しに登録してあった内容は消えません。同じ名前の項目を作り直しても戻らないので注意してください。",
      ok: "削除する", danger: true,
    });
    if (!yes) return;
    list.splice(+b.dataset.remove, 1);
    renderRows(key);
  }));
}

function move(key, i, d) {
  const list = drafts[key];
  const j = i + d;
  if (j < 0 || j >= list.length) return;
  [list[i], list[j]] = [list[j], list[i]];
  renderRows(key);
}

function addRow(key) {
  drafts[key].push({ id: newId(), label: "" });
  renderRows(key);
  document.querySelector(`${ROW_LISTS[key]} li:last-child input`).focus();
}

$("#btn-fields").onclick = () => {
  // コピーを作って編集
  drafts.fields = state.fields.map((f) => ({ ...f }));
  drafts.colorFields = state.colorFields.map((f) => ({ ...f }));
  renderRows("fields");
  renderRows("colorFields");
  drafts.dateFields = state.dateFields.map((f) => ({ ...f }));
  renderRows("dateFields");
  drafts.postTemplates = state.postTemplates.map((t) => ({ ...t }));
  renderTemplates();
  renderStorageInfo();
  $("#dlg-fields").returnValue = "";
  $("#dlg-fields").showModal();
};

// 投稿テンプレートの一覧 (名前 + 文章。↑↓ で並べ替え、✕ で削除。保存を押すまで反映しない)
function renderTemplates() {
  const list = drafts.postTemplates;
  const box = $("#tpl-rows");
  box.innerHTML = list.map((t, i) => `
    <div class="tpl-row">
      <div class="tpl-head">
        <label class="tpl-label" for="tpl-name-${i}">名前</label>
        <input type="text" class="tpl-name" id="tpl-name-${i}" data-i="${i}" value="${esc(t.name)}" placeholder="例: ファンアート">
        <button type="button" data-tpl-up="${i}" title="上へ">↑</button>
        <button type="button" data-tpl-down="${i}" title="下へ">↓</button>
        <button type="button" data-tpl-remove="${i}" class="danger" title="削除">✕</button>
      </div>
      <label class="tpl-label tpl-label-text" for="tpl-text-${i}">投稿内容</label>
      <textarea class="tpl-text" id="tpl-text-${i}" data-i="${i}" rows="2" placeholder="例: {名前}さんのファンアートを描きました！ {ファンアート}">${esc(t.text)}</textarea>
    </div>`).join("");
  box.querySelectorAll(".tpl-name").forEach((inp) => (inp.oninput = () => (list[inp.dataset.i].name = inp.value)));
  box.querySelectorAll(".tpl-text").forEach((ta) => (ta.oninput = () => (list[ta.dataset.i].text = ta.value)));
  const swap = (i, j) => {
    if (j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    renderTemplates();
  };
  box.querySelectorAll("[data-tpl-up]").forEach((b) => (b.onclick = () => swap(+b.dataset.tplUp, +b.dataset.tplUp - 1)));
  box.querySelectorAll("[data-tpl-down]").forEach((b) => (b.onclick = () => swap(+b.dataset.tplDown, +b.dataset.tplDown + 1)));
  box.querySelectorAll("[data-tpl-remove]").forEach((b) => (b.onclick = async () => {
    const t = list[+b.dataset.tplRemove];
    const yes = await askConfirm({ title: `テンプレート「${t.name || "名前なし"}」を削除しますか？`, body: "「保存」を押すまでは、まだ削除されません。", ok: "削除する", danger: true });
    if (!yes) return;
    list.splice(+b.dataset.tplRemove, 1);
    renderTemplates();
  }));
}
$("#btn-add-tpl").onclick = () => {
  drafts.postTemplates.push({ id: newId(), name: "", text: "" });
  renderTemplates();
  document.querySelector("#tpl-rows .tpl-row:last-child .tpl-name").focus();
};

$("#dlg-fields").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.isComposing && e.target.matches("input[type=text]")) e.preventDefault();
});

$("#btn-add-field").onclick = () => addRow("fields");
$("#btn-add-color-field").onclick = () => addRow("colorFields");
$("#btn-add-date-field").onclick = () => addRow("dateFields");

// 保存するテンプレートの一覧 (名前も文章も空の行は捨てる。名前が空なら番号を付ける)
const cleanTemplates = (list) => list
  .map((t) => ({ id: t.id, name: t.name.trim(), text: t.text.trim() }))
  .filter((t) => t.name || t.text)
  .map((t, i) => ({ ...t, name: t.name || `テンプレート${i + 1}` }));

$("#dlg-fields").addEventListener("close", () => {
  if ($("#dlg-fields").returnValue !== "ok") return;
  // 空の項目名は保存しない
  const clean = (list) => list.map((f) => ({ id: f.id, label: f.label.trim() })).filter((f) => f.label);
  const fields = clean(drafts.fields);
  // 文字の項目が 1 つも無いと名前を登録できないので、保存しない
  if (!fields.length) return toast("文字の項目は 1 つ以上必要です。保存しませんでした");
  store.saveSettings({
    fields,
    colorFields: clean(drafts.colorFields),
    dateFields: clean(drafts.dateFields),
    postTemplates: cleanTemplates(drafts.postTemplates),
    postTemplate: cleanTemplates(drafts.postTemplates).find((t) => t.text)?.text || "", // 前の形 (1 つだけ) も残しておく
  }).then(reload).catch(fail);
  toast("設定を保存しました");
});

// ------------------------------------------------------------
// バックアップ (書き出し・読み込み)
//  - 「文字だけ」: .json ファイル (軽い)
//  - 「画像も含めて」: .zip ファイル (別の端末へのお引っ越しにも使える)
// ------------------------------------------------------------
// Vtuber 1 人分のうち、バックアップに入れる項目
const BACKUP_KEYS = ["values", "memo", "colors", "links", "birthday", "birthdayCountdown", "dates", "countdown", "hidden", "favorite", "folders", "icon", "drawings", "createdAt"];

// 文字の部分 (設定と Vtuber の情報) をまとめる
function backupData() {
  return {
    app: "oshi-memo",           // 推しメモ帳のバックアップであることの印
    version: 1,
    exportedAt: new Date().toISOString(),
    fields: state.fields,
    colorFields: state.colorFields,
    dateFields: state.dateFields,
    postTemplates: state.postTemplates,
    postTemplate: state.postTemplates.find((t) => t.text.trim())?.text || "", // 前の形 (1 つだけ) も入れておく
    events: state.events, // カレンダーの予定
    vtubers: state.vtubers.map((v) => {
      const out = { id: v.id };
      BACKUP_KEYS.forEach((k) => v[k] !== undefined && (out[k] = v[k]));
      return out;
    }),
  };
}

// ファイルとしてダウンロードさせる
function downloadBlob(blob, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

const today = () => new Date().toISOString().slice(0, 10);

// 書き出した日時を覚えておく (バックアップのお知らせに使う)
async function markBackedUp() {
  await store.saveSettings({ lastBackupAt: Date.now() });
  state.lastBackupAt = Date.now();
  renderDetail(); // バックアップのお知らせを消す
  renderStorageInfo();
}

// 文字だけ
$("#btn-export").onclick = async () => {
  const data = backupData();
  downloadBlob(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }), `oshimemo-${today()}.json`);
  await markBackedUp();
  toast(`${data.vtubers.length} 人分を書き出しました (画像なし)`);
};

// 画像も含めて (zip)
$("#btn-export-zip").onclick = async () => {
  try {
    toast("書き出し中… (画像が多いと時間がかかります)");
    const data = backupData();
    const zip = new JSZip();
    const images = await store.listAllImages();
    // 画像の情報 (サムネイルは読み込み時に作り直すので入れない)
    data.images = images.map(({ thumb, ...meta }) => meta);
    zip.file("data.json", JSON.stringify(data, null, 2));
    for (const img of images) {
      const blob = await store.getImageBlob(img.id);
      if (blob) zip.file(`images/${img.id}`, blob);
    }
    // 画像はもともと圧縮されているので、zip では圧縮しない (速い)
    const blob = await zip.generateAsync({ type: "blob", compression: "STORE" });
    downloadBlob(blob, `oshimemo-${today()}-full.zip`);
    await markBackedUp();
    toast(`${data.vtubers.length} 人・画像 ${images.length} 枚を書き出しました`);
  } catch (e) {
    fail(e);
  }
};

$("#btn-import").onclick = () => $("#import-input").click();
$("#import-input").onchange = async (e) => {
  const file = e.target.files[0];
  e.target.value = ""; // 同じファイルをもう一度選べるようにする
  if (!file) return;
  try {
    // zip なら中の data.json と画像を、json ならそのまま読む
    const isZip = /\.zip$/i.test(file.name) || file.type.includes("zip");
    const zip = isZip ? await JSZip.loadAsync(file) : null;
    const text = zip ? await zip.file("data.json")?.async("string") : await file.text();
    const data = JSON.parse(text || "{}");
    if (data.app !== "oshi-memo" || !Array.isArray(data.vtubers)) return toast("Oshi Memo のバックアップファイルではありません");
    const imageCount = Array.isArray(data.images) ? data.images.length : 0;
    const yes = await askConfirm({
      title: "バックアップを読み込みますか？",
      body: `推し ${data.vtubers.length} 人分${imageCount ? `・画像 ${imageCount} 枚` : ""}のデータを読み込みます。同じ推しのデータは、バックアップの内容で上書きされます。`,
      ok: "読み込む",
    });
    if (!yes) return;

    // 項目・テンプレート
    const settings = {};
    // 項目の一覧は、ID と項目名がどちらも文字になっている行だけ読み込む (壊れた行は捨てる)
    const cleanFields = (list) => Array.isArray(list)
      ? list.filter((f) => f && typeof f.id === "string" && f.id && typeof f.label === "string").map((f) => ({ id: f.id, label: f.label }))
      : null;
    const fields = cleanFields(data.fields), colorFields = cleanFields(data.colorFields), dateFields = cleanFields(data.dateFields);
    if (fields && fields.length) settings.fields = fields; // 文字の項目は 1 つ以上必要
    if (colorFields) settings.colorFields = colorFields;
    if (dateFields) settings.dateFields = dateFields;
    if (Array.isArray(data.postTemplates) || typeof data.postTemplate === "string") {
      settings.postTemplates = templatesOf(data);
      settings.postTemplate = settings.postTemplates.find((t) => t.text.trim())?.text || "";
    }
    await store.saveSettings(settings);

    // 推しの登録内容 (名前など) は、文字のものだけにそろえる
    const cleanIds = (list) => (Array.isArray(list) ? list.filter((s) => typeof s === "string") : []);
    const cleanValues = (values) => Object.fromEntries(
      Object.entries(values && typeof values === "object" && !Array.isArray(values) ? values : {}).filter(([, s]) => typeof s === "string"));
    // Vtuber (ID が正しいものだけ)
    const validId = (id) => typeof id === "string" && /^[A-Za-z0-9]{1,40}$/.test(id);
    for (const v of data.vtubers) {
      if (!v || typeof v !== "object" || !validId(v.id)) continue; // 壊れた行は飛ばす
      const now = (await store.getVtuber(v.id)) || { id: v.id, createdAt: Date.now() };
      const out = { ...now };
      BACKUP_KEYS.forEach((k) => v[k] !== undefined && (out[k] = v[k]));
      out.values = cleanValues(out.values);
      for (const k of ["hidden", "countdown"]) if (v[k] !== undefined) out[k] = cleanIds(v[k]);
      if (v.birthdayCountdown !== undefined && typeof v.birthdayCountdown !== "boolean") delete out.birthdayCountdown;
      if (v.drawings !== undefined) out.drawings = drawingsOf({ drawings: v.drawings }); // 記録 (壊れた行・危ないリンクは捨てる) // 名前などが無い・壊れているときも一覧が表示できるように
      await store.putVtuber(out);
    }

    // カレンダーの予定: バックアップの予定で上書き (同じ予定は置き換え、ほかの予定は残す)
    //  (推しが見つからない予定は読み込まない)
    if (Array.isArray(data.events)) {
      const ids = new Set((await store.listVtubers()).map((v) => v.id));
      const incoming = cleanEvents(data.events).filter((e) => ids.has(e.vtuberId));
      const keep = cleanEvents((await store.getSettings())?.events).filter((e) => !incoming.some((x) => x.id === e.id));
      await store.saveSettings({ events: [...keep, ...incoming] });
    }

    // 画像 (zip のときだけ)
    let restored = 0;
    if (zip && imageCount) {
      for (const meta of data.images) {
        if (!validId(meta.id) || !validId(meta.vtuberId)) continue;
        const entry = zip.file(`images/${meta.id}`);
        if (!entry) continue;
        toast(`画像を読み込み中… (${restored + 1}/${imageCount})`);
        const blob = new Blob([await entry.async("arraybuffer")], { type: meta.type || "image/jpeg" });
        const bitmap = await createImageBitmap(blob);
        const thumb = await makeThumb(bitmap);
        bitmap.close();
        await store.addImage({ ...meta, thumb }, blob);
        restored++;
      }
    }
    $("#dlg-fields").close("cancel"); // 古い内容のまま保存されないよう、保存せずに閉じる
    await reload();
    toast(`読み込みました${restored ? ` (画像 ${restored} 枚)` : ""}`);
  } catch (err) {
    fail(err);
  }
};

// ------------------------------------------------------------
// 端末保存についてのお知らせ
// ------------------------------------------------------------
// 画面の上に出すお知らせ (バックアップをしばらくしていないとき)
function backupNoticeHtml() {
  if (!state.vtubers.length) return "";
  const days = state.lastBackupAt ? Math.floor((Date.now() - state.lastBackupAt) / 86400000) : null;
  if (days !== null && days < BACKUP_REMIND_DAYS) return "";
  // 一度もバックアップしていないときは、最初の登録から 7 日たったら知らせる
  const firstAt = Math.min(...state.vtubers.map((v) => v.createdAt || Date.now()));
  if (days === null && Date.now() - firstAt < 7 * 86400000) return "";
  return `
    <section class="notice">
      <p>💾 ${days === null ? "まだバックアップをしていません。" : `最後のバックアップから ${days} 日たちました。`}
        データはこの端末の中だけにあるので、ときどき書き出しておくと安心です。</p>
      <button id="btn-notice-backup">バックアップする</button>
    </section>`;
}

// 設定画面の「保存について」の欄
async function renderStorageInfo() {
  const u = await store.usage().catch(() => null);
  const mb = (n) => (n / 1024 / 1024).toFixed(1);
  $("#storage-info").innerHTML = `
    <li>使っている容量: ${u ? `約 ${mb(u.usage)} MB (使える目安 ${mb(u.quota)} MB)` : "不明"}</li>
    <li>ブラウザによる自動削除の防止: ${state.persisted ? "✅ ON" : "⚠ OFF (ホーム画面に追加すると ON になりやすくなります)"}</li>
    <li>最後のバックアップ: ${state.lastBackupAt ? new Date(state.lastBackupAt).toLocaleDateString("ja-JP") : "まだありません"}</li>`;
}

// ------------------------------------------------------------
// 推しの選択欄 (文字を打つと候補が出る。名前・ふりがなで検索、ひらがな/カタカナは区別しない)
//  - 本当の値は隠した <select> に入れておく (保存のときは今までどおり select.value を読む)
//  - 見える部分は「文字の入力欄」と「候補の一覧」
// ------------------------------------------------------------
const oshiPickers = new Map(); // select → {input, list, items, active, dirty}
function attachOshiPicker(sel) {
  sel.hidden = true;
  const box = document.createElement("div");
  box.className = "oshi-pick";
  box.innerHTML = `<input type="text" class="oshi-pick-input" role="combobox" aria-autocomplete="list" aria-expanded="false" autocomplete="off" spellcheck="false" placeholder="名前・ふりがなで検索">` +
    `<ul class="oshi-pick-list" role="listbox" hidden></ul>`;
  sel.after(box);
  const pk = { sel, input: box.querySelector("input"), list: box.querySelector("ul"), items: [], active: -1, dirty: false };
  oshiPickers.set(sel, pk);
  const { input, list } = pk;
  // 候補を出す (q: 打った文字。空なら全員)
  const show = (q) => {
    const nq = normalize(q.trim());
    pk.items = [...sel.options].filter((o) => {
      if (!nq) return true;
      const v = state.vtubers.find((x) => x.id === o.value);
      return normalize(o.textContent + " " + (v ? Object.values(v.values || {}).join(" ") : "")).includes(nq);
    }).map((o) => o.value);
    pk.active = pk.items.indexOf(sel.value) >= 0 && !nq ? pk.items.indexOf(sel.value) : pk.items.length ? 0 : -1;
    const ff = furiganaField();
    list.innerHTML = pk.items.map((id, i) => {
      const v = state.vtubers.find((x) => x.id === id);
      const name = [...sel.options].find((o) => o.value === id).textContent;
      const kana = v && ff ? (v.values || {})[ff.id] || "" : "";
      return `<li role="option" data-id="${esc(id)}" class="${i === pk.active ? "active" : ""}" aria-selected="${id === sel.value}">` +
        (v ? avatarHtml(v, "cal-avatar") : `<span class="cal-avatar no-icon">?</span>`) +
        `<span class="oshi-pick-name">${esc(name)}</span>${kana && kana !== name ? `<span class="oshi-pick-kana">${esc(kana)}</span>` : ""}</li>`;
    }).join("") || `<li class="none">見つかりません</li>`;
    list.hidden = false;
    input.setAttribute("aria-expanded", "true");
    list.querySelector("li.active")?.scrollIntoView({ block: "nearest" });
  };
  const hide = () => { list.hidden = true; input.setAttribute("aria-expanded", "false"); };
  // 候補を選ぶ
  const choose = (id) => {
    sel.value = id;
    pk.dirty = false;
    syncOshiPicker(sel);
    hide();
  };
  input.addEventListener("focus", () => { input.select(); show(pk.dirty ? input.value : ""); });
  input.addEventListener("input", () => { pk.dirty = true; show(input.value); check(); });
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (list.hidden) return show(pk.dirty ? input.value : "");
      if (!pk.items.length) return;
      pk.active = (pk.active + (e.key === "ArrowDown" ? 1 : -1) + pk.items.length) % pk.items.length;
      list.querySelectorAll("li").forEach((li, i) => li.classList.toggle("active", i === pk.active));
      list.querySelector("li.active")?.scrollIntoView({ block: "nearest" });
    } else if (e.key === "Enter" && !list.hidden) {
      e.preventDefault(); // 保存はしないで、候補を選ぶだけ
      if (pk.active >= 0) choose(pk.items[pk.active]);
    } else if (e.key === "Escape" && !list.hidden) {
      e.preventDefault(); // ダイアログは閉じないで、候補だけ閉じる
      hide();
    }
  });
  // 候補を押したとき (入力欄から離れる前に選ぶ。<label> の中なので、押した動きはここで止める)
  list.addEventListener("mousedown", (e) => e.preventDefault());
  list.addEventListener("click", (e) => {
    e.preventDefault();
    const li = e.target.closest("li[data-id]");
    if (li) choose(li.dataset.id);
  });
  input.addEventListener("blur", () => {
    hide();
    // 打った文字が、ちょうど 1 人の名前と同じなら、その推しを選ぶ
    if (pk.dirty) {
      const hit = [...sel.options].filter((o) => normalize(o.textContent) === normalize(input.value.trim()));
      if (hit.length === 1) choose(hit[0].value);
    }
    check();
  });
  // 候補から選ばずに文字だけ変えたときは保存できないようにする
  const check = () => input.setCustomValidity(pk.dirty ? "推しを候補から選んでください" : "");
  sel.addEventListener("change", () => { pk.dirty = false; syncOshiPicker(sel); });
}
// 隠した <select> の値に合わせて、入力欄の文字をそろえる (ダイアログを開いたとき・選んだとき)
function syncOshiPicker(sel) {
  const pk = oshiPickers.get(sel);
  if (!pk) return;
  const o = sel.options[sel.selectedIndex];
  pk.input.value = o ? o.textContent : "";
  pk.dirty = false;
  pk.input.setCustomValidity("");
  pk.list.hidden = true;
}
attachOshiPicker($("#ev-vtuber"));
attachOshiPicker($("#dr-vtuber"));

// ------------------------------------------------------------
// 記録 (推しごとに、イラストや小説などの「投稿日・投稿のリンク・メモ」を残す)
// ------------------------------------------------------------
// 記録の一覧を正しい形のものだけにして、新しい順に並べる
//  (画像は imageIds に最大 4 枚。前の形 (imageId に 1 枚) の記録も読めるようにする)
const RECORD_MAX_IMAGES = 4;
const isId = (x) => typeof x === "string" && /^[A-Za-z0-9]{1,40}$/.test(x);
function drawingsOf(v) {
  return (Array.isArray(v.drawings) ? v.drawings : [])
    .filter((d) => d && isId(d.id) && isYmd(d.date))
    .map((d) => ({
      id: d.id, date: d.date,
      url: typeof d.url === "string" && d.url.length <= 2000 && safeUrl(d.url) ? d.url : "",
      memo: typeof d.memo === "string" ? d.memo.slice(0, 200) : "",
      // 付けた画像 (「記録」フォルダの画像の ID。重なりや壊れた値は捨てる)
      imageIds: [...new Set((Array.isArray(d.imageIds) ? d.imageIds : [d.imageId]).filter(isId))].slice(0, RECORD_MAX_IMAGES),
    }))
    .sort((a, b) => b.date.localeCompare(a.date));
}

// v: 推し (カレンダーから新しく追加するときは null にして、推しを選べるようにする) / d: 編集する記録 / date: 最初に入れておく投稿日
function openDrawingDialog(v, d, date) {
  if (!v && !state.vtubers.length) return toast("先に推しを追加してください");
  state.editingDrawing = { vid: v ? v.id : null, id: d ? d.id : null };
  $("#drawing-title").textContent = d ? "記録を編集" : "記録を追加";
  // 推しの選択欄: 推しが決まっていないとき (カレンダーから追加) だけ出す。最初に選んでおくのは最後に選んだ推し
  $("#dr-vtuber-row").hidden = !!v;
  if (!v) {
    const list = [...state.vtubers].sort((a, b) => titleOf(a).localeCompare(titleOf(b), "ja"));
    const pick = list.some((x) => x.id === state.lastEventVtuber) ? state.lastEventVtuber : list[0].id;
    $("#dr-vtuber").innerHTML = list.map((x) => `<option value="${x.id}" ${x.id === pick ? "selected" : ""}>${esc(titleOf(x))}</option>`).join("");
    syncOshiPicker($("#dr-vtuber")); // 文字を打てる選択欄にも名前を入れる
  }
  $("#dr-date").value = d ? d.date : date || ymd(todayDate());
  $("#dr-url").value = d ? d.url : "";
  $("#dr-memo").value = d ? d.memo : "";
  $("#dr-delete").hidden = !d;
  // 画像: items = 並んでいる画像 ({id} は前から付いている画像、{file} は新しく選んだ画像)。
  //       removed = 外した前からの画像 (保存したときに消す)。どちらも保存するまでは覚えておくだけ
  state.editingDrawing.items = (d ? d.imageIds : []).map((id) => ({ id }));
  state.editingDrawing.removed = [];
  $("#dr-file").value = "";
  showDrawingImages();
  checkDrawingForm();
  $("#dlg-drawing").returnValue = "";
  $("#dlg-drawing").showModal();
}
// 記録の画像の小さい表示 (推しのページの「記録」欄用。押すと拡大。「記録」フォルダから消されていたら出さない)
function recThumbHtml(d) {
  const imgs = d.imageIds.map((id) => state.images.find((i) => i.id === id)).filter(Boolean);
  return imgs.length ? `<span class="rec-thumbs">` +
    imgs.map((img) => `<img class="rec-thumb" src="${thumbUrl(img)}" data-open="${img.id}" alt="" title="押すと大きく表示">`).join("") + `</span>` : "";
}

// ダイアログの画像のプレビュー (1 枚ずつ ✕ で外せる)
function showDrawingImages() {
  const ed = state.editingDrawing, box = $("#dr-previews");
  box.querySelectorAll("img[data-blob]").forEach((i) => URL.revokeObjectURL(i.src));
  box.innerHTML = ed.items.map((it, i) =>
    `<div class="dr-pv"><img ${it.file ? `src="${URL.createObjectURL(it.file)}" data-blob="1"` : `data-pv-id="${it.id}"`} alt="">` +
    `<button type="button" class="dr-pv-del" data-pv-del="${i}" title="この画像を外す" aria-label="この画像を外す">✕</button></div>`).join("");
  // 前から付いている画像は、あとからサムネイルを入れる (「記録」フォルダから消されていたら、一覧からも外す)
  box.querySelectorAll("img[data-pv-id]").forEach((el) => {
    getImageMeta(el.dataset.pvId).then((img) => {
      if (state.editingDrawing !== ed || !el.isConnected) return;
      if (img) return (el.src = thumbUrl(img));
      ed.items = ed.items.filter((it) => it.id !== el.dataset.pvId);
      showDrawingImages();
    }).catch(() => {});
  });
  box.querySelectorAll("[data-pv-del]").forEach((b) => (b.onclick = () => {
    const [it] = ed.items.splice(+b.dataset.pvDel, 1);
    if (it && it.id) ed.removed.push(it.id);
    showDrawingImages();
  }));
  // ボタン: あと何枚選べるか。上限まで付いたら隠す
  const left = RECORD_MAX_IMAGES - ed.items.length;
  $("#dr-image-pick").hidden = left <= 0;
  $("#dr-image-pick").textContent = ed.items.length ? `＋ 画像を追加 (あと ${left} 枚)` : "画像を選ぶ";
}
$("#dr-image-pick").onclick = () => $("#dr-file").click();
$("#dr-file").addEventListener("change", () => {
  const ed = state.editingDrawing;
  const files = [...$("#dr-file").files].filter((f) => f.type.startsWith("image/"));
  $("#dr-file").value = "";
  if (!files.length) return toast("画像のファイルを選んでください");
  const left = RECORD_MAX_IMAGES - ed.items.length;
  if (files.length > left) toast(`画像は ${RECORD_MAX_IMAGES} 枚までです。最初の ${left} 枚を入れました`);
  ed.items.push(...files.slice(0, left).map((file) => ({ file })));
  showDrawingImages();
});

// リンクは http:// か https:// で始まるものだけ
function checkDrawingForm() {
  const u = $("#dr-url").value.trim();
  $("#dr-url").setCustomValidity(u && !safeUrl(u) ? "https:// で始まる URL を入れてください" : "");
}
$("#dr-url").addEventListener("input", checkDrawingForm);

// 保存 (その推しの記録を丸ごと書き直す)
function saveDrawings(vid, list) {
  const v = state.vtubers.find((x) => x.id === vid);
  if (!v) return;
  v.drawings = list;
  renderDetail();
  saveVtuberDrawings(vid, list);
}
$("#dlg-drawing").addEventListener("close", async () => {
  if ($("#dlg-drawing").returnValue !== "ok") return;
  const ed = state.editingDrawing || {};
  const { id } = ed;
  // 推し: 決まっていなければ (カレンダーから追加したとき) 選んだ推し
  const vid = state.editingDrawing.vid || $("#dr-vtuber").value;
  const v = state.vtubers.find((x) => x.id === vid);
  if (!v || !isYmd($("#dr-date").value)) return;
  if (!state.editingDrawing.vid) state.lastEventVtuber = vid;
  // カレンダーを見ているときは、保存した日を選んだ状態にする
  if (state.view === "calendar") { const t = fromYmd($("#dr-date").value); state.cal = { y: t.getFullYear(), m: t.getMonth() + 1, sel: ymd(t) }; }
  const d = { id: id || newId(), date: $("#dr-date").value, url: $("#dr-url").value.trim(), memo: $("#dr-memo").value.trim().slice(0, 200), imageIds: [] };
  // 新しく選んだ画像は、その推しの「記録」フォルダに 1 枚ずつ保存する (並べた順のまま)
  const added = [];
  try {
    const news = ed.items.filter((it) => it.file);
    for (const [n, it] of news.entries()) {
      toast(`画像を保存中… (${n + 1}/${news.length})`);
      it.id = await addRecordImage(v, it.file, `${d.date.replace(/-/g, "/")}${d.memo ? " " + d.memo : ""}`, d.url);
      added.push(it.id);
    }
  } catch (e) {
    if (added.length) deleteRecordImages(added); // 途中まで保存した画像は片付ける
    return fail(e); // 画像を保存できなかったときは、記録も保存しない
  }
  d.imageIds = ed.items.map((it) => it.id).filter(Boolean);
  // 記録のリンクを変えたときは、前から付いている画像のリンクも同じにする
  const before = id && drawingsOf(v).find((x) => x.id === id);
  const kept = ed.items.filter((it) => !it.file).map((it) => it.id);
  saveDrawings(vid, [...drawingsOf(v).filter((x) => x.id !== d.id), d]);
  if (ed.removed.length) deleteRecordImages(ed.removed); // 外した画像は消す
  if (before && before.url !== d.url) kept.forEach((imgId) => setRecordImageUrl(imgId, d.url));
  toast(id ? "記録を保存しました" : "記録を追加しました");
});
$("#dr-delete").onclick = async () => {
  const { vid, id } = state.editingDrawing || {};
  $("#dlg-drawing").close("cancel");
  const v = state.vtubers.find((x) => x.id === vid);
  const imageIds = (v && (drawingsOf(v).find((x) => x.id === id) || {}).imageIds) || [];
  if (!(await askConfirm({ title: "この記録を削除しますか？", body: imageIds.length ? "付けた画像も一緒に削除されます。元に戻せません。" : "元に戻せません。", ok: "削除する", danger: true }))) return;
  if (v) saveDrawings(vid, drawingsOf(v).filter((x) => x.id !== id));
  if (imageIds.length) deleteRecordImages(imageIds); // 付けた画像も一緒に消す
  toast("記録を削除しました");
};

// ------------------------------------------------------------
// カレンダー (誕生日・記念日・予定)
//  - 上に 1 か月分のカレンダー、下に選んだ日の内容を出す
//  - 予定は「どの推しの予定か」を選んで登録する
// ------------------------------------------------------------
const WEEK = ["日", "月", "火", "水", "木", "金", "土"];
const CAL_ICON = { bday: "🎂", anniv: "🎉", event: "📌", draw: "📝" };
const pad2 = (n) => String(n).padStart(2, "0");
// 日付 → 「2026-10-25」の形 (予定の保存とカレンダーのマスの目印に使う)
const ymd = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const isYmd = (s) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);
const isTime = (s) => typeof s === "string" && /^\d{2}:\d{2}$/.test(s);
// 「2026-10-25」→ 日付
const fromYmd = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };

// 予定の一覧を、正しい形のものだけにそろえる (壊れた行は捨てる)
function cleanEvents(list) {
  return (Array.isArray(list) ? list : [])
    .filter((e) => e && typeof e.id === "string" && /^[A-Za-z0-9]{1,40}$/.test(e.id) &&
      typeof e.vtuberId === "string" && isYmd(e.date) && typeof e.title === "string")
    .map((e) => {
      // 終日か (前の形の予定には allDay が無いので、時刻が無ければ終日にする)
      const allDay = typeof e.allDay === "boolean" ? e.allDay : !isTime(e.time);
      return {
        id: e.id, vtuberId: e.vtuberId, date: e.date,
        endDate: isYmd(e.endDate) && e.endDate > e.date ? e.endDate : "", // 終了日 (1 日だけの予定は "")
        allDay,
        time: !allDay && isTime(e.time) ? e.time : "",            // 開始時刻
        endTime: !allDay && isTime(e.endTime) ? e.endTime : "",   // 終了時刻 (なくても OK)
        title: e.title.slice(0, 100),
        memo: typeof e.memo === "string" ? e.memo.slice(0, 1000) : "",
        url: typeof e.url === "string" && e.url.length <= 2000 && safeUrl(e.url) ? e.url : "", // リンク (http・https だけ)
      };
    });
}

// その日 (「2026-10-25」の形) が予定の期間に入っているか
const eventCovers = (ev, key) => key >= ev.date && key <= (ev.endDate || ev.date);
// 予定の最後の日
const eventEnd = (ev) => ev.endDate || ev.date;
// 予定をスマホなどのカレンダーに入れるためのファイル (.ics) を作ってダウンロードさせる
//  - 時刻つきの予定は 30 分前に通知が出るようにしておく (通知はスマホのカレンダーが出す)
//  - 時刻はその端末の時間 (日本時間) のまま入れる
function downloadIcs(ev) {
  const v = state.vtubers.find((x) => x.id === ev.vtuberId);
  const who = v ? titleOf(v) : "";
  // .ics の文字のきまり: 「\」「;」「,」「改行」は前に \ を付ける
  const t = (s) => String(s).replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
  const d8 = (key) => key.replace(/-/g, "");
  const nextDay = (key) => { const d = fromYmd(key); d.setDate(d.getDate() + 1); return ymd(d); };
  const hm = (time) => time.replace(":", "") + "00";
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Oshi Memo//JA", "CALSCALE:GREGORIAN", "BEGIN:VEVENT",
    `UID:${ev.id}@oshi-memo`, `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "")}`];
  if (ev.allDay) {
    // 終日: 終わりの日は「次の日」を入れるきまり
    lines.push(`DTSTART;VALUE=DATE:${d8(ev.date)}`, `DTEND;VALUE=DATE:${d8(nextDay(eventEnd(ev)))}`);
  } else {
    const endKey = eventEnd(ev);
    // 終了時刻が無いときは、1 日の予定なら 1 時間後、期間の予定なら最後の日の 23:59 にする
    let end;
    if (ev.endTime) end = `${d8(endKey)}T${hm(ev.endTime)}`;
    else if (ev.endDate) end = `${d8(endKey)}T235900`;
    else { const d = fromYmd(ev.date); const [h, m] = ev.time.split(":").map(Number); d.setHours(h + 1, m); end = `${d8(ymd(d))}T${String(d.getHours()).padStart(2, "0")}${String(d.getMinutes()).padStart(2, "0")}00`; }
    lines.push(`DTSTART:${d8(ev.date)}T${hm(ev.time)}`, `DTEND:${end}`);
  }
  lines.push(`SUMMARY:${t((who ? `【${who}】` : "") + ev.title)}`);
  const desc = [ev.memo, ev.url].filter(Boolean).join("\n");
  if (desc) lines.push(`DESCRIPTION:${t(desc)}`);
  if (ev.url) lines.push(`URL:${ev.url}`);
  if (!ev.allDay) lines.push("BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${t(ev.title)}`, "TRIGGER:-PT30M", "END:VALARM");
  lines.push("END:VEVENT", "END:VCALENDAR");
  // 名前は「oshimemo-2026-10-25.ics」の形
  downloadBlob(new Blob([lines.join("\r\n") + "\r\n"], { type: "text/calendar;charset=utf-8" }), `oshimemo-${ev.date}.ics`);
  toast("カレンダー用のファイルを作りました。開くとスマホのカレンダーに追加できます");
}

// 予定に登録したリンクを開くボタン (リンクが無ければ空)。押すと新しいタブで開く
const eventLinkHtml = (ev) => (ev.url ? `<a class="ev-link" href="${esc(ev.url)}" target="_blank" rel="noopener noreferrer" title="${esc(ev.url)}">🔗 開く</a>` : "");
// 「10/17」の形 (曜日つきなら「10/17 (土)」)
const md = (key, week) => { const d = fromYmd(key); return `${d.getMonth() + 1}/${d.getDate()}` + (week ? ` (${WEEK[d.getDay()]})` : ""); };
// 予定の日時の表示
//  - 1 日だけ: 「終日」「18:00」「18:00〜21:00」
//  - 期間: 「10/17〜10/19」「10/17 18:00〜10/19 21:00」
function eventWhen(ev) {
  if (!ev.endDate) return ev.allDay ? "終日" : ev.time + (ev.endTime ? `〜${ev.endTime}` : "");
  if (ev.allDay) return `${md(ev.date)}〜${md(ev.endDate)}`;
  return `${md(ev.date)} ${ev.time}〜${md(ev.endDate)}${ev.endTime ? ` ${ev.endTime}` : ""}`;
}
// 同じ日の予定の並べ方: 終日 (と前の日から続いている予定) が先、あとは開始時刻の早い順
const eventSortKey = (ev, key) => (ev.allDay || ev.date !== key ? "" : ev.time);

// その日に表示するもの [{kind: "bday" | "anniv" | "event", v, text, time, ev}]
function calendarItems(date) {
  const y = date.getFullYear(), m = date.getMonth() + 1, d = date.getDate();
  // 毎年の日付 (誕生日・記念日) がこの日か (うるう年以外の 2/29 は 2/28 に出す。年が未来のものは出さない)
  const isThisDay = (x) => { const t = dateIn(y, x.m, x.d); return t.getMonth() + 1 === m && t.getDate() === d && !(x.y > y); };
  const items = [];
  for (const v of state.vtubers) {
    if (hasBirthday(v) && isThisDay(v.birthday)) items.push({ kind: "bday", v, text: "誕生日" });
    // 日付の項目 (デビュー日など。この推しで非表示にしている項目は出さない)
    const hidden = hiddenOf(v);
    for (const f of state.dateFields) {
      const x = (v.dates || {})[f.id];
      if (hidden.has(f.id) || !isDate(x) || !isThisDay(x)) continue;
      const n = x.y ? y - x.y : 0;
      items.push({ kind: "anniv", v, text: n > 0 ? `${f.label} ${n}周年` : f.label });
    }
  }
  // 登録した予定
  const key = ymd(date);
  for (const ev of state.events) {
    if (eventCovers(ev, key)) items.push({ kind: "event", v: state.vtubers.find((x) => x.id === ev.vtuberId), ev, time: eventSortKey(ev, key), text: ev.title });
  }
  // 記録 (投稿日に出す)
  for (const v of state.vtubers) {
    for (const d of drawingsOf(v)) if (d.date === key) items.push({ kind: "draw", v, dr: d, text: d.memo || "記録" });
  }
  // 誕生日 → 記念日 → 予定 → 記録 (予定は時刻の早い順。時刻なしが先)
  const order = { bday: 0, anniv: 1, event: 2, draw: 3 };
  return items.sort((a, b) => order[a.kind] - order[b.kind] || (a.time || "").localeCompare(b.time || ""));
}

// カレンダーを開く (date: 「2026-10-25」の形。省略すると今日の月・今日を選ぶ)
function openCalendar(date) {
  const d = isYmd(date) ? fromYmd(date) : todayDate();
  state.view = "calendar";
  state.backToCal = null;
  state.cal = { y: d.getFullYear(), m: d.getMonth() + 1, sel: ymd(d) };
  closeDrawer();
  renderDetail();
  window.scrollTo({ top: 0 });
}
$("#btn-cal").onclick = () => openCalendar();

// カレンダーから推しのページへ (戻る操作・「← カレンダーに戻る」でカレンダーに戻れるようにする)
function openFromCalendar(id) {
  const back = { ...state.cal };
  select(id);
  state.backToCal = back;
  history.pushState({ oshiFromCal: true }, ""); // スマホの「戻る」で、アプリの前のページに行かずに戻れるように
  renderDetail();
}
// 戻る操作をしたとき: カレンダーから来ていたらカレンダーに戻す
window.addEventListener("popstate", () => {
  if (!state.backToCal) return;
  state.view = "calendar";
  state.cal = state.backToCal;
  state.backToCal = null;
  renderDetail();
  window.scrollTo({ top: 0 });
});

// 表示する月を動かす (diff: -1 で前の月、+1 で次の月)
function moveMonth(diff) {
  const d = new Date(state.cal.y, state.cal.m - 1 + diff, 1);
  state.cal.y = d.getFullYear();
  state.cal.m = d.getMonth() + 1;
  renderDetail();
}

// マスに出す段の数 (これより多い日は「+2」のように数だけ出す)
const CAL_LANES = 3;
// 1 週間分のマスに出すものと、出す位置 (s: 始まりの列, e: 終わりの列, lane: 上から何段目)
//  - 期間の予定は 1 本の棒 (bar) にする。長いものから上の段に置く
//  - 誕生日・記念日・1 日だけの予定は、その日の列に 1 つずつ置く
function weekItems(days) {
  const keys = days.map(ymd), out = [];
  for (const ev of state.events) {
    if (!ev.endDate) continue;
    const s = keys.findIndex((k) => eventCovers(ev, k));
    if (s < 0) continue;
    let e = s;
    while (e + 1 < 7 && eventCovers(ev, keys[e + 1])) e++;
    out.push({ bar: true, kind: "event", ev, v: state.vtubers.find((x) => x.id === ev.vtuberId), text: ev.title, s, e,
      startsHere: ev.date === keys[s], endsHere: eventEnd(ev) === keys[e] });
  }
  // (期間の予定どうしは開始時刻の順にそろえておく)
  out.sort((a, b) => (b.e - b.s) - (a.e - a.s) || a.s - b.s || a.ev.date.localeCompare(b.ev.date));
  days.forEach((d, i) => calendarItems(d).filter((x) => !(x.kind === "event" && x.ev.endDate))
    .forEach((x) => out.push({ ...x, s: i, e: i })));
  // 空いている一番上の段に入れていく
  const used = [];
  for (const it of out) {
    let l = 0;
    while (used[l] && used[l].slice(it.s, it.e + 1).some(Boolean)) l++;
    used[l] = used[l] || Array(7).fill(false);
    for (let c = it.s; c <= it.e; c++) used[l][c] = true;
    it.lane = l;
  }
  return out;
}

function renderCalendar() {
  const main = $("#detail");
  const { y, m, sel } = state.cal;
  const first = new Date(y, m - 1, 1);
  const start = new Date(y, m - 1, 1 - first.getDay()); // カレンダーの左上 (前の月の日曜日のこともある)
  const today = ymd(todayDate());
  // 日付のマス (最大 6 週。6 週目が全部次の月なら描かない)
  //  1 週ごとに 1 行。期間の予定は、その週の中で 1 本の棒にしてつなげて出す
  let cells = `<div class="cal-head-row">` +
    WEEK.map((w, i) => `<div class="cal-week${i === 0 ? " sun" : i === 6 ? " sat" : ""}">${w}</div>`).join("") + `</div>`;
  for (let w = 0; w < 6; w++) {
    const days = Array.from({ length: 7 }, (_, i) => new Date(y, m - 1, 1 - first.getDay() + w * 7 + i));
    if (w === 5 && days[0].getMonth() !== m - 1) break;
    const keys = days.map(ymd);
    const items = weekItems(days);
    let row = days.map((d, i) => {
      const key = keys[i], count = calendarItems(d).length;
      const cls = ["cal-day", d.getMonth() !== m - 1 && "other", key === today && "today", key === sel && "sel",
        d.getDay() === 0 && "sun", d.getDay() === 6 && "sat"].filter(Boolean).join(" ");
      return `<button type="button" class="${cls}" style="grid-column:${i + 1}" data-day="${key}" aria-label="${d.getMonth() + 1}月${d.getDate()}日${count ? ` (${count}件)` : ""}">` +
        `<span class="cal-num">${d.getDate()}</span></button>`;
    }).join("");
    // マスの中: 推しのアイコン (右上に 🎂🎉📌) + 内容。上から CAL_LANES 段まで出して、入りきらない分は「+2」のように数だけ
    const av = (x) => `<span class="cal-av">${x.v ? avatarHtml(x.v, "cal-avatar") : `<span class="cal-avatar no-icon">?</span>`}<span class="cal-badge">${CAL_ICON[x.kind]}</span></span>`;
    for (const x of items.filter((x) => x.lane < CAL_LANES)) {
      const pos = `grid-column:${x.s + 1} / ${x.e + 2};grid-row:${x.lane + 2}`;
      const covers = keys.slice(x.s, x.e + 1).join(" "); // テスト・読み上げ用: この印が出ている日
      row += x.bar
        // 期間の予定: 棒 (週をまたぐときは、続きの側の端を四角にする)
        ? `<div class="cal-bar${x.startsHere ? " start" : ""}${x.endsHere ? " end" : ""}" style="${pos}" data-covers="${covers}">${av(x)}<span class="cal-ev-text">${esc(x.text)}</span></div>`
        : `<div class="cal-ev" style="${pos}" data-covers="${covers}">${av(x)}<span class="cal-ev-text">${esc(x.text)}</span></div>`;
    }
    days.forEach((d, i) => {
      const hidden = items.filter((x) => x.lane >= CAL_LANES && x.s <= i && i <= x.e).length;
      if (hidden) row += `<span class="cal-more" style="grid-column:${i + 1};grid-row:${CAL_LANES + 2}">+${hidden}</span>`;
    });
    cells += `<div class="cal-row">${row}</div>`;
  }
  // 選んだ日の内容
  const sd = fromYmd(sel);
  // 予定 (誕生日・記念日・予定) と記録は、別々の見出しに分けて出す
  const listHtml = (items) => items.map((x) => {
    const name = x.v ? esc(titleOf(x.v)) : "(削除した推し)";
    const head = `<span class="cal-icon">${CAL_ICON[x.kind]}</span>` +
      (x.kind === "event" ? `<span class="cal-time">${eventWhen(x.ev)}</span>` : "") +
      `<span class="cal-who">${name}</span><span class="cal-what">${esc(x.text)}</span>`;
    // 予定は押すと編集、誕生日・記念日は押すとその推しのページへ
    return x.kind === "event"
      ? `<li class="cal-li"><button type="button" class="cal-item" data-event="${x.ev.id}" title="押すと編集">${head}` +
        (x.ev.memo ? `<span class="cal-memo">${esc(x.ev.memo)}</span>` : "") + `</button>${eventLinkHtml(x.ev)}` +
        `<button type="button" class="ev-ics" data-ics="${x.ev.id}" title="スマホなどのカレンダーアプリに追加">📲 カレンダーに追加</button></li>`
      : x.kind === "draw"
      // 記録は押すと編集 (リンクがあれば横に 🔗 開く)
      ? `<li class="cal-li"><button type="button" class="cal-item" data-cal-drawing="${x.dr.id}" data-vid="${x.v.id}" title="押すと編集">${head}</button>` +
        `${eventLinkHtml(x.dr)}</li>`
      : `<li><button type="button" class="cal-item" data-select="${x.v.id}" title="押すと推しのページへ">${head}</button></li>`;
  }).join("");
  const dayItems = calendarItems(sd);
  const plans = listHtml(dayItems.filter((x) => x.kind !== "draw"));
  const draws = listHtml(dayItems.filter((x) => x.kind === "draw"));
  main.innerHTML = `
    <section class="card cal">
      <div class="cal-head">
        <button type="button" id="cal-prev" class="icon-btn" aria-label="前の月">◀</button>
        <h2>${y}年${m}月</h2>
        <button type="button" id="cal-next" class="icon-btn" aria-label="次の月">▶</button>
        <button type="button" id="cal-today" class="cal-today-btn">今日</button>
      </div>
      <div class="cal-grid">${cells}</div>
      <p class="hint cal-legend">🎂 誕生日　🎉 記念日　📌 予定　📝 記録</p>
    </section>
    <section class="card cal-list">
      <h3>${sd.getMonth() + 1}月${sd.getDate()}日 (${WEEK[sd.getDay()]})</h3>
      <div class="cal-box plan">
        <h4 class="cal-sub">📌 予定・誕生日・記念日<span class="cal-count">${(plans.match(/<li/g) || []).length} 件</span></h4>
        ${plans ? `<ul>${plans}</ul>` : `<p class="none">この日の予定はありません</p>`}
        <button type="button" id="btn-add-event" class="primary">＋ この日に予定を追加</button>
      </div>
      <div class="cal-box draw">
        <h4 class="cal-sub">📝 記録（描いたイラストなど）<span class="cal-count">${(draws.match(/<li/g) || []).length} 件</span></h4>
        ${draws ? `<ul>${draws}</ul>` : `<p class="none">この日の記録はありません</p>`}
        <button type="button" id="btn-cal-drawing">＋ この日に記録を追加</button>
      </div>
    </section>`;
  $("#cal-prev").onclick = () => moveMonth(-1);
  $("#cal-next").onclick = () => moveMonth(1);
  $("#cal-today").onclick = () => openCalendar();
  // 日付を押すと、その日を選ぶ (前後の月の日なら、その月に移る)
  main.querySelectorAll("[data-day]").forEach((b) => (b.onclick = () => {
    const d = fromYmd(b.dataset.day);
    state.cal = { y: d.getFullYear(), m: d.getMonth() + 1, sel: b.dataset.day };
    renderDetail();
  }));
  main.querySelectorAll("[data-event]").forEach((b) => (b.onclick = () => openEventDialog(state.events.find((e) => e.id === b.dataset.event))));
  // 📲: スマホなどのカレンダーに追加
  main.querySelectorAll("[data-ics]").forEach((b) => (b.onclick = () => downloadIcs(state.events.find((e) => e.id === b.dataset.ics))));
  $("#btn-add-event").onclick = () => openEventDialog(null, sel);
  // 記録: 追加 (推しはダイアログで選ぶ) と編集
  $("#btn-cal-drawing").onclick = () => openDrawingDialog(null, null, sel);
  main.querySelectorAll("[data-cal-drawing]").forEach((b) => (b.onclick = () => {
    const v = state.vtubers.find((x) => x.id === b.dataset.vid);
    if (v) openDrawingDialog(v, drawingsOf(v).find((d) => d.id === b.dataset.calDrawing));
  }));
  // 誕生日・記念日を押すと推しのページへ
  main.querySelectorAll("[data-select]").forEach((b) => (b.onclick = () => openFromCalendar(b.dataset.select)));
}

// 予定の追加・編集ダイアログを開く (ev が null なら新しい予定。date はその日付で始める。vtuberId を渡すとその推しを選んでおく)
function openEventDialog(ev, date, vtuberId) {
  if (!state.vtubers.length) return toast("先に推しを追加してください");
  const d = $("#dlg-event");
  state.editingEventId = ev ? ev.id : null;
  $("#event-title").textContent = ev ? "予定を編集" : "予定を追加";
  // 推しの選択肢 (名前の順)。最初に選んでおく推し: 編集なら予定の推し、追加なら最後に選んだ推し
  const list = [...state.vtubers].sort((a, b) => titleOf(a).localeCompare(titleOf(b), "ja"));
  const pick = ev ? ev.vtuberId : vtuberId ? vtuberId : (state.lastEventVtuber && list.some((v) => v.id === state.lastEventVtuber) ? state.lastEventVtuber : list[0].id);
  $("#ev-vtuber").innerHTML = list.map((v) => `<option value="${v.id}" ${v.id === pick ? "selected" : ""}>${esc(titleOf(v))}</option>`).join("") +
    // 推しを削除した予定は「(削除した推し)」のまま残す
    (ev && !list.some((v) => v.id === ev.vtuberId) ? `<option value="${esc(ev.vtuberId)}" selected>(削除した推し)</option>` : "");
  syncOshiPicker($("#ev-vtuber")); // 文字を打てる選択欄にも名前を入れる
  $("#ev-date").value = ev ? ev.date : date;
  $("#ev-end-date").value = ev ? ev.endDate : "";
  $("#ev-allday").checked = ev ? ev.allDay : false;
  $("#ev-time").value = ev ? ev.time : "";
  $("#ev-end-time").value = ev ? ev.endTime : "";
  checkEventForm();
  $("#ev-title").value = ev ? ev.title : "";
  $("#ev-url").value = ev ? ev.url : "";
  $("#ev-memo").value = ev ? ev.memo : "";
  $("#ev-delete").hidden = !ev;
  d.returnValue = "";
  d.showModal();
}

// 保存
$("#dlg-event").addEventListener("close", () => {
  if ($("#dlg-event").returnValue !== "ok") return;
  const ev = {
    id: state.editingEventId || newId(),
    vtuberId: $("#ev-vtuber").value,
    date: $("#ev-date").value,
    endDate: $("#ev-end-date").value,
    allDay: $("#ev-allday").checked,
    time: $("#ev-time").value,
    endTime: $("#ev-end-time").value,
    title: $("#ev-title").value.trim().slice(0, 100),
    memo: $("#ev-memo").value.trim().slice(0, 1000),
    url: $("#ev-url").value.trim(),
  };
  if (!isYmd(ev.date) || !ev.title) return toast("タイトルと日付を入れてください。保存しませんでした");
  Object.assign(ev, cleanEvents([ev])[0]); // 終日なら時刻を消す・終了日が開始日と同じなら消す など、形をそろえる
  state.lastEventVtuber = ev.vtuberId;
  // 保存した日を選んだ状態にする (別の月の日付にしたときは、その月に移る)
  const d = fromYmd(ev.date);
  state.cal = { y: d.getFullYear(), m: d.getMonth() + 1, sel: ev.date };
  saveEvents([...state.events.filter((e) => e.id !== ev.id), ev]);
  toast(state.editingEventId ? "予定を保存しました" : "予定を追加しました");
});

// 入力のチェックと、終日の切り替え
//  - 終日: 時刻の欄を隠す。終日でないときは開始時刻が必要
//  - 終了日は開始日より前にできない。同じ日なら終了時刻は開始時刻より後
function checkEventForm() {
  const all = $("#ev-allday").checked, s = $("#ev-date").value, e = $("#ev-end-date").value;
  document.querySelectorAll(".ev-time-input").forEach((t) => (t.hidden = all));
  $("#ev-time").required = !all;
  $("#ev-end-date").min = s;
  $("#ev-end-date").setCustomValidity(e && s && e < s ? "終了日は開始日と同じか、それより後にしてください" : "");
  const st = $("#ev-time").value, et = $("#ev-end-time").value;
  $("#ev-end-time").setCustomValidity(!all && st && et && (!e || e === s) && et <= st ? "終了時刻は開始時刻より後にしてください" : "");
  // リンクは http:// か https:// で始まるものだけ
  const u = $("#ev-url").value.trim();
  $("#ev-url").setCustomValidity(u && !safeUrl(u) ? "https:// で始まる URL を入れてください" : "");
}
["#ev-allday", "#ev-date", "#ev-end-date", "#ev-time", "#ev-end-time", "#ev-url"].forEach((sel) => $(sel).addEventListener("input", checkEventForm));
$("#ev-allday").addEventListener("change", checkEventForm);

// 削除
$("#ev-delete").onclick = async () => {
  const id = state.editingEventId;
  $("#dlg-event").close("cancel");
  if (!(await askConfirm({ title: "この予定を削除しますか？", body: "元に戻せません。", ok: "削除する", danger: true }))) return;
  saveEvents(state.events.filter((e) => e.id !== id));
  toast("予定を削除しました");
};

// 記録を保存する (公開版: この端末の中に保存)
function saveVtuberDrawings(vid, drawings) {
  store.updateVtuber(vid, { drawings }).then(reload).catch(fail);
}

// 記録の画像を、その推しの「記録」フォルダに保存する (フォルダが無ければ作る)。保存した画像の ID を返す
const RECORD_FOLDER = "記録";
async function addRecordImage(v, file, memo, url) {
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) throw new Error("この画像はこのブラウザで開けない形式のため、保存できませんでした");
  const thumb = await makeThumb(bitmap);
  const { width, height } = bitmap;
  bitmap.close();
  if (!(v.folders || []).includes(RECORD_FOLDER)) await store.updateVtuber(v.id, { folders: [...(v.folders || []), RECORD_FOLDER] });
  const id = newId();
  const base = file.name && file.name !== "image.png" ? file.name.replace(/\.[^.]+$/, "") : `record_${Date.now()}`;
  try {
    await store.addImage({
      id, vtuberId: v.id, folder: RECORD_FOLDER, name: `${base}.${extOf(file.type)}`, type: file.type,
      thumb, width, height, createdAt: Date.now(), order: nextOrder(), memo, ...(url ? { url } : {}),
    }, file);
  } catch (e) {
    if (e && e.name === "QuotaExceededError") throw new Error("端末の空き容量が足りません");
    throw e;
  }
  return id;
}
// 画像 1 枚の情報 (サムネイル付き) を読む。無ければ null/undefined
const getImageMeta = (id) => store.getImage(id);
// 記録の画像のリンクを変える (記録のリンクを変えたとき)
function setRecordImageUrl(id, url) {
  store.updateImages([id], { url }).then(reload).catch(fail);
}
// 記録の画像を消す (記録を削除したとき・画像を変えたとき)
function deleteRecordImages(ids) {
  store.deleteImages(ids).then(reload).catch(fail);
}

// 予定を保存して描き直す (先に画面だけ変えて、保存が終わったら読み直す)
function saveEvents(events) {
  state.events = events;
  renderDetail();
  store.saveSettings({ events }).then(reload).catch(fail);
}

// ------------------------------------------------------------
// 画面全体を描き直す
// ------------------------------------------------------------
function render() {
  if (!state.ready) return;
  renderList();
  renderDetail();
}

$("#search").oninput = renderList;
// 右上の「？ 注意点」
$("#btn-help").onclick = () => $("#dlg-help").showModal();

start();
