const LAT = 36.6486, LON = 138.1948;
const CACHE_KEY = "nagano-weather-cache-v1";
const $ = (id) => document.getElementById(id);

const WMO = {
  0:["快晴","☀️"],1:["晴れ","🌤️"],2:["晴れ時々くもり","⛅"],3:["くもり","☁️"],
  45:["霧","🌫️"],48:["霧氷","🌫️"],51:["霧雨","🌦️"],53:["霧雨","🌦️"],55:["霧雨","🌧️"],
  56:["着氷性の霧雨","🌧️"],57:["着氷性の霧雨","🌧️"],
  61:["弱い雨","🌦️"],63:["雨","🌧️"],65:["強い雨","🌧️"],
  66:["着氷性の雨","🌧️"],67:["着氷性の雨","🌧️"],
  71:["弱い雪","🌨️"],73:["雪","❄️"],75:["強い雪","❄️"],77:["雪あられ","🌨️"],
  80:["にわか雨","🌦️"],81:["にわか雨","🌧️"],82:["激しいにわか雨","⛈️"],
  85:["にわか雪","🌨️"],86:["にわか雪","❄️"],
  95:["雷雨","⛈️"],96:["雷雨（ひょう）","⛈️"],99:["雷雨（ひょう）","⛈️"],
};
const wmo = (c) => WMO[c] || ["不明","・"];
const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const fmt = (v, d=0) => isNum(v) ? v.toFixed(d) : "--";
const parseJst = (s) => new Date(`${s}+09:00`);
const hhmm = (s) => (typeof s === "string" && s.length >= 16) ? s.slice(11,16) : "--:--";

function windDir(deg){
  if(!isNum(deg)) return "";
  const dirs=["北","北北東","北東","東北東","東","東南東","南東","南南東","南","南南西","南西","西南西","西","西北西","北西","北北西"];
  return dirs[Math.round(deg/22.5)%16];
}

/* ---------- 傘判定（純粋関数） ---------- */
// rows: [{pop, rain, snow}] 判定対象時間帯分。nullは欠損として扱い、晴天判定には使わない。
export function judgeUmbrella(rows){
  const pops = rows.map(r=>r.pop).filter(isNum);
  const rains = rows.map(r=>r.rain).filter(isNum);
  const snows = rows.map(r=>r.snow).filter(isNum);
  if(!pops.length && !rains.length) return {level:"unknown", reasons:["予報データを取得できませんでした"]};
  const maxPop = pops.length ? Math.max(...pops) : null;
  const maxRain = rains.length ? Math.max(...rains) : null;
  const totalRain = rains.length ? rains.reduce((a,b)=>a+b,0) : null;
  const wetHours = rains.filter(v=>v>=0.1).length;
  const reasons = [];
  let level = "none";
  const raise = (lv, why) => {
    const order = {none:0, folding:1, umbrella:2};
    if(order[lv] > order[level]) level = lv;
    reasons.push(why);
  };
  if(isNum(maxPop) && maxPop >= 60) raise("umbrella", `最大降水確率${Math.round(maxPop)}%`);
  else if(isNum(maxPop) && maxPop >= 30) raise("folding", `最大降水確率${Math.round(maxPop)}%`);
  if(isNum(maxRain) && maxRain >= 1.0) raise("umbrella", `1時間に最大${maxRain.toFixed(1)}mmの雨`);
  else if(isNum(maxRain) && maxRain >= 0.1) raise("folding", "弱い雨の予想あり");
  if(isNum(totalRain) && totalRain >= 2.0) raise("umbrella", `合計${totalRain.toFixed(1)}mmの雨`);
  else if(isNum(totalRain) && totalRain >= 0.3) raise("folding", `合計${totalRain.toFixed(1)}mmの雨`);
  if(wetHours >= 3) raise("umbrella", "雨の時間帯が長め");
  // 欠損がある状態で「傘なし」とは言わない
  const missing = rows.some(r=>!isNum(r.pop) && !isNum(r.rain));
  if(level === "none" && missing) return {level:"unknown", reasons:["一部の予報データが欠けています"], maxPop, maxRain, totalRain};
  return {level, reasons, maxPop, maxRain, totalRain,
          snowExpected: snows.some(v=>v>0)};
}

const LEVEL_TEXT = {
  none: "傘なしでよさそう",
  folding: "折りたたみ傘があると安心",
  umbrella: "傘を持っていこう",
  unknown: "判定できません",
};

/* ---------- データ取得 ---------- */
async function fetchJson(url, timeoutMs=10000){
  const ctrl = new AbortController();
  const t = setTimeout(()=>ctrl.abort(), timeoutMs);
  try{
    const res = await fetch(url, {signal: ctrl.signal, cache:"no-cache"});
    if(!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally { clearTimeout(t); }
}

function openMeteoUrl(){
  const p = new URLSearchParams({
    latitude: LAT, longitude: LON, timezone: "Asia/Tokyo", forecast_days: "7",
    // 既定は km/h。表示と強風判定（15 m/s）は m/s 前提なので明示する。
    wind_speed_unit: "ms",
    current: "temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,weather_code,wind_speed_10m,wind_direction_10m,wind_gusts_10m",
    hourly: "temperature_2m,apparent_temperature,relative_humidity_2m,precipitation_probability,precipitation,rain,showers,snowfall,weather_code,wind_speed_10m,wind_gusts_10m,uv_index,is_day",
    daily: "weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset,uv_index_max,precipitation_probability_max,wind_speed_10m_max,wind_gusts_10m_max",
  });
  return `https://api.open-meteo.com/v1/forecast?${p}`;
}

function loadCache(){
  try{ return JSON.parse(localStorage.getItem(CACHE_KEY)); }catch{ return null; }
}
function saveCache(data){
  try{ localStorage.setItem(CACHE_KEY, JSON.stringify({fetchedAt: Date.now(), data})); }catch{}
}

/* ---------- 描画 ---------- */
function hourlyRows(data){
  const h = data.hourly;
  if(!h || !Array.isArray(h.time)) return [];
  return h.time.map((time,i)=>({
    time, date: parseJst(time),
    temp: h.temperature_2m?.[i], apparent: h.apparent_temperature?.[i],
    // 降水確率・降水量は「その時刻までの1時間」= 直前の時間帯の値として扱う
    pop: h.precipitation_probability?.[i], precip: h.precipitation?.[i],
    rain: (isNum(h.rain?.[i]) || isNum(h.showers?.[i]))
      ? (h.rain?.[i]||0) + (h.showers?.[i]||0) : null,
    snow: h.snowfall?.[i], code: h.weather_code?.[i],
    humidity: h.relative_humidity_2m?.[i], wind: h.wind_speed_10m?.[i],
    gust: h.wind_gusts_10m?.[i], uv: h.uv_index?.[i],
  }));
}

function judgeWindow(rows, now){
  // 今日の外出 7〜22時のうち現在以降。22時以降は今後12時間。
  const jstNow = new Date(now.getTime() + 9*3600e3);
  const hour = jstNow.getUTCHours();
  let end;
  if(hour >= 22){ end = new Date(now.getTime() + 12*3600e3); }
  else{
    end = new Date(Date.UTC(jstNow.getUTCFullYear(), jstNow.getUTCMonth(), jstNow.getUTCDate(), 22-9));
  }
  const start = hour < 7
    ? new Date(Date.UTC(jstNow.getUTCFullYear(), jstNow.getUTCMonth(), jstNow.getUTCDate(), 7-9))
    : now;
  // 降水は直前1時間積算なので、対象時間帯 [start,end) には (start, end] の行が対応する
  return rows.filter(r => r.date > start && r.date <= end);
}

function renderConclusion(manual, auto, alerts){
  const card = $("conclusionCard");
  let level, title, comment, meta;
  if(manual && manual.conclusion){
    title = manual.conclusion;
    comment = manual.comment || "";
    level = manual.level || auto.level;
    meta = manual.updated_at ? `Museが3サービスを勘案して ${manual.updated_at} に更新` : "Museが3サービスを勘案";
    if(manual.sources_checked?.length) meta += `（確認: ${manual.sources_checked.join("・")}）`;
  }else{
    level = auto.level;
    title = LEVEL_TEXT[level];
    comment = auto.reasons.length ? auto.reasons.join("、") + "。" : "まとまった降水の予想は見当たりません。";
    meta = "Open-Meteoの予報から自動判定（今日の外出時間帯）";
  }
  card.dataset.level = level;
  $("conclusionTitle").textContent = title;
  $("conclusionComment").textContent = comment;
  $("conclusionMeta").textContent = meta;
  const ul = $("alerts");
  ul.innerHTML = "";
  ul.hidden = !alerts.length;
  for(const a of alerts){ const li=document.createElement("li"); li.textContent=a; ul.appendChild(li); }
}

function renderHourly(rows, now){
  const startIdx = Math.max(0, rows.findIndex(r => r.date > now) - 1);
  const view = rows.slice(startIdx, startIdx + 24);
  const head = $("hourlyHead");
  head.innerHTML = '<th scope="col" class="rowhead">項目</th>';
  view.forEach((r,i)=>{
    const th = document.createElement("th");
    th.scope = "col";
    // 時刻表示: 気温はその時刻、降水は直前1時間なので「○時台」は行時刻-1時間
    th.textContent = `${r.date.getHours()}時`;
    if(i===0) th.classList.add("now-col");
    head.appendChild(th);
  });
  const lines = [
    ["天気", r => { const [label,icon]=wmo(r.code); return `${icon} ${label}`; }],
    ["気温℃", r => fmt(r.temp)],
    ["体感℃", r => fmt(r.apparent)],
    ["降水確率%", r => isNum(r.pop) ? `${Math.round(r.pop)}` : "--"],
    ["降水量mm", r => isNum(r.precip) ? r.precip.toFixed(1) : "--"],
  ];
  const body = $("hourlyBody");
  body.innerHTML = "";
  for(const [label, fn] of lines){
    const tr = document.createElement("tr");
    const th = document.createElement("th");
    th.scope = "row"; th.className = "rowhead"; th.textContent = label;
    tr.appendChild(th);
    view.forEach((r,i)=>{
      const td = document.createElement("td");
      td.textContent = fn(r);
      if(i===0) td.classList.add("now-col");
      tr.appendChild(td);
    });
    body.appendChild(tr);
  }
  $("hourlyEmpty").hidden = view.length > 0;
  if(!view.length) $("hourlyEmpty").textContent = "時間別予報を取得できませんでした。";
}

function renderDetails(data, rows, now){
  const c = data.current || {};
  const d = data.daily || {};
  $("nowTemp").textContent = fmt(c.temperature_2m);
  $("nowSub").textContent = `体感 ${fmt(c.apparent_temperature)}℃`;
  $("nowWeather").textContent = wmo(c.weather_code)[1] + " " + wmo(c.weather_code)[0];
  const range = `最高 ${fmt(d.temperature_2m_max?.[0])}℃ / 最低 ${fmt(d.temperature_2m_min?.[0])}℃`;
  $("todayRange").textContent = range;
  $("dRange").textContent = range;
  $("dWind").textContent = isNum(c.wind_speed_10m)
    ? `${windDir(c.wind_direction_10m)} ${c.wind_speed_10m.toFixed(1)} m/s` : "--";
  $("dHumidity").textContent = isNum(c.relative_humidity_2m) ? `${Math.round(c.relative_humidity_2m)}%` : "--";
  const cur = rows.find(r => r.date > now) || rows[rows.length-1];
  $("dUv").textContent = isNum(cur?.uv) ? cur.uv.toFixed(1) : (isNum(d.uv_index_max?.[0]) ? `最大 ${d.uv_index_max[0].toFixed(1)}` : "--");
  $("dSunrise").textContent = hhmm(d.sunrise?.[0]);
  $("dSunset").textContent = hhmm(d.sunset?.[0]);

  const wb = $("weeklyBody");
  wb.innerHTML = "";
  const days = ["日","月","火","水","木","金","土"];
  (d.time || []).forEach((dateStr,i)=>{
    const dt = new Date(`${dateStr}T00:00:00+09:00`);
    const tr = document.createElement("tr");
    const cells = [
      i===0 ? "今日" : `${dt.getMonth()+1}/${dt.getDate()}（${days[dt.getDay()]}）`,
      `${wmo(d.weather_code?.[i])[1]} ${wmo(d.weather_code?.[i])[0]}`,
      `${fmt(d.temperature_2m_max?.[i])}℃`,
      `${fmt(d.temperature_2m_min?.[i])}℃`,
      isNum(d.precipitation_probability_max?.[i]) ? `${Math.round(d.precipitation_probability_max[i])}%` : "--",
    ];
    for(const text of cells){ const td=document.createElement("td"); td.textContent=text; tr.appendChild(td); }
    wb.appendChild(tr);
  });
  if(!d.time?.length) wb.innerHTML = '<tr><td colspan="5">週間予報を取得できませんでした。</td></tr>';
}

function buildAlerts(data, rows, now){
  const alerts = [];
  const win = judgeWindow(rows, now);
  if(win.some(r=>isNum(r.snow) && r.snow>0) || win.some(r=>[71,73,75,77,85,86].includes(r.code)))
    alerts.push("雪の予想があります。路面の凍結や積雪に注意してください。");
  const maxGust = Math.max(...win.map(r=>r.gust).filter(isNum), -Infinity);
  if(maxGust >= 15) alerts.push(`強風注意（最大瞬間風速 ${maxGust.toFixed(0)} m/s）。傘よりレインウェアが向いています。`);
  if(win.some(r=>[95,96,99].includes(r.code)))
    alerts.push("雷雨の可能性があります。屋外活動に注意してください。");
  const minTemp = Math.min(...win.map(r=>r.temp).filter(isNum), Infinity);
  if(minTemp <= 0 && win.some(r=>isNum(r.precip) && r.precip>0))
    alerts.push("気温が0℃以下で降水の予想があります。凍結に注意してください。");
  return alerts;
}

function freshnessText(fetchedAt, stale){
  const mins = Math.round((Date.now()-fetchedAt)/60000);
  const when = mins < 1 ? "たった今" : mins < 60 ? `${mins}分前` : `${Math.floor(mins/60)}時間前`;
  return stale
    ? `最新の予報を取得できませんでした。前回取得（${when}）の予報を表示しています。`
    : `予報データ取得: ${when}`;
}

/* ---------- 雨雲レーダー（遅延読み込み） ---------- */
let radarStarted = false;
function initRadar(){
  if(radarStarted) return;
  radarStarted = true;
  const status = $("radarStatus");
  if(typeof L === "undefined"){ status.textContent = "地図ライブラリを読み込めませんでした"; return; }
  const map = L.map("map", {scrollWheelZoom:false}).setView([LAT, LON], 10);
  L.tileLayer("https://cyberjapandata.gsi.go.jp/xyz/pale/{z}/{x}/{y}.png", {
    attribution: "出典：国土地理院", maxZoom: 18,
  }).addTo(map);
  L.marker([LAT, LON]).addTo(map).bindPopup("長野市中心部");
  const transparent = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
  let layer = null, frames = [], timer = null, idx = 0;

  const tileUrl = (f) =>
    `https://www.jma.go.jp/bosai/jmatile/data/nowc/${f.basetime}/none/${f.validtime}/surf/hrpns/{z}/{x}/{y}.png`;
  const fmtValid = (v) => {
    // validtime は UTC の YYYYMMDDHHmmss
    const d = new Date(Date.UTC(+v.slice(0,4), +v.slice(4,6)-1, +v.slice(6,8), +v.slice(8,10), +v.slice(10,12)));
    return d.toLocaleTimeString("ja-JP", {hour:"2-digit", minute:"2-digit", timeZone:"Asia/Tokyo"});
  };
  function showFrame(i){
    idx = i;
    const f = frames[i];
    if(!f) return;
    if(layer) map.removeLayer(layer);
    layer = L.tileLayer(tileUrl(f), {
      opacity: 0.7, maxZoom: 10, errorTileUrl: transparent, attribution: "気象庁",
    }).addTo(map);
    $("radarTime").textContent = `${fmtValid(f.validtime)} ${f.validtime===f.basetime ? "実況" : "予測"}`;
  }
  async function loadFrames(){
    status.textContent = "雨雲データを読み込み中…";
    try{
      const [n1, n2] = await Promise.allSettled([
        fetchJson("https://www.jma.go.jp/bosai/jmatile/data/nowc/targetTimes_N1.json"),
        fetchJson("https://www.jma.go.jp/bosai/jmatile/data/nowc/targetTimes_N2.json"),
      ]);
      const obs = n1.status==="fulfilled" ? n1.value.filter(t=>t.basetime===t.validtime) : [];
      const fc  = n2.status==="fulfilled" ? n2.value.filter(t=>t.validtime>t.basetime) : [];
      const latest = obs[obs.length-1];
      if(!latest) throw new Error("no frames");
      const past = obs.slice(-7);                       // 過去30分（5分刻み）
      const future = fc.filter(t=>t.basetime===latest.basetime).slice(0,7); // 未来30分
      frames = [...past, ...future];
      showFrame(past.length-1);
      $("radarPlay").disabled = frames.length < 2;
      $("radarLatest").disabled = false;
      status.textContent = "再生で過去30分〜未来30分を表示";
    }catch{
      status.textContent = "雨雲データを取得できませんでした";
      $("radarTime").textContent = "取得失敗";
    }
  }
  $("radarPlay").addEventListener("click", () => {
    if(timer){ clearInterval(timer); timer=null; $("radarPlay").textContent="再生"; return; }
    $("radarPlay").textContent = "停止";
    let i = 0; showFrame(i);
    timer = setInterval(()=>{ i=(i+1)%frames.length; showFrame(i); }, 600);
  });
  $("radarLatest").addEventListener("click", () => {
    if(timer){ clearInterval(timer); timer=null; $("radarPlay").textContent="再生"; }
    const i = frames.findIndex(f=>f.validtime===f.basetime && f===frames.filter(x=>x.validtime===x.basetime).at(-1));
    showFrame(i>=0 ? i : frames.length-1);
  });
  document.addEventListener("visibilitychange", () => {
    if(document.hidden && timer){ clearInterval(timer); timer=null; $("radarPlay").textContent="再生"; }
  });
  loadFrames();
}

/* ---------- 起動 ---------- */
async function main(){
  const now = new Date();
  $("updatedAt").textContent = now.toLocaleString("ja-JP", {
    month:"long", day:"numeric", weekday:"short", hour:"2-digit", minute:"2-digit", timeZone:"Asia/Tokyo",
  }) + " 時点";

  const [manualRes, meteoRes] = await Promise.allSettled([
    fetchJson("data.json", 5000),
    fetchJson(openMeteoUrl()),
  ]);
  const manual = manualRes.status==="fulfilled" ? manualRes.value : null;
  if(manual?.links){
    const ul = $("sourceLinks");
    ul.innerHTML = "";
    const names = {weathernews:"ウェザーニューズ（長野市）", yahoo:"Yahoo!天気（長野市）", jma:"気象庁（長野県）"};
    for(const [key,url] of Object.entries(manual.links)){
      const li=document.createElement("li");
      const a=document.createElement("a");
      a.href=url; a.target="_blank"; a.rel="noopener"; a.textContent=names[key]||key;
      li.appendChild(a); ul.appendChild(li);
    }
  }
  if(manual?.sources_checked?.length)
    $("sourcesChecked").textContent = `Museが確認したサービス: ${manual.sources_checked.join("・")}`;

  let data = null, fetchedAt = Date.now(), stale = false;
  if(meteoRes.status==="fulfilled" && meteoRes.value?.hourly){
    data = meteoRes.value; saveCache(data);
  }else{
    const cache = loadCache();
    if(cache?.data){ data = cache.data; fetchedAt = cache.fetchedAt; stale = true; }
  }

  if(data){
    const rows = hourlyRows(data);
    const auto = judgeUmbrella(judgeWindow(rows, now));
    const ageH = (Date.now()-fetchedAt)/3600e3;
    if(stale && ageH > 3 && !manual){
      auto.level = "unknown";
      auto.reasons = ["予報データが古いため判定できません"];
    }
    renderConclusion(manual, auto, buildAlerts(data, rows, now));
    renderHourly(rows, now);
    renderDetails(data, rows, now);
    $("freshness").textContent = freshnessText(fetchedAt, stale);
  }else{
    renderConclusion(manual, {level:"unknown", reasons:["予報データを取得できませんでした"]}, []);
    $("hourlyEmpty").textContent = "時間別予報を取得できませんでした。";
    $("weeklyBody").innerHTML = '<tr><td colspan="5">週間予報を取得できませんでした。</td></tr>';
    $("freshness").textContent = "予報データを取得できませんでした。通信環境を確認して再読み込みしてください。";
  }

  const radarSection = $("map");
  if("IntersectionObserver" in window){
    const io = new IntersectionObserver((entries)=>{
      if(entries.some(e=>e.isIntersecting)){ initRadar(); io.disconnect(); }
    }, {rootMargin:"200px"});
    io.observe(radarSection);
  }else{
    initRadar();
  }
}

main();
