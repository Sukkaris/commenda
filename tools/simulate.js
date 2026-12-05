#!/usr/bin/env node
'use strict';
/*
 * Commenda の釣り合いを確かめる試算。
 * index.html の <script> をそのまま読み込み、ゲーム本体の関数（hire / accept / haggle /
 * refuse / sell / payDebt / endDay）を機械的な戦略で呼び出して、勝率と平均評判を数える。
 * 数値や処理は写し取らないので、本体を直せば試算もそれに従う。
 *
 * 使い方：node tools/simulate.js [回数]   （既定 3000 回／戦略）
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const RUNS = Math.max(1, parseInt(process.argv[2], 10) || 3000);
const HTML = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const m = HTML.match(/<script>([\s\S]*?)<\/script>/);
if (!m) { console.error('index.html の中に <script> が見つかりません。'); process.exit(1); }
const GAME_SRC = m[1];

/* 画面まわりの差し替え。描画・保存・知らせは何もしない */
function makeGame(){
  const dummyEl = () => ({ innerHTML:'', textContent:'', classList:{add(){}, remove(){}}, value:'' });
  const ctx = {
    console,
    document: { getElementById: dummyEl, addEventListener(){}, createElement: dummyEl, body:{appendChild(){}} },
    window: { scrollTo(){} },
    localStorage: { getItem(){ return null; }, setItem(){}, removeItem(){} },
    navigator: {},
    location: { protocol:'file:' },
    performance: { now: () => 0 },
    confirm: () => true,
    setTimeout: () => 0, clearTimeout(){},
    btoa: s => Buffer.from(s, 'binary').toString('base64'),
    atob: s => Buffer.from(s, 'base64').toString('binary')
  };
  vm.createContext(ctx);
  vm.runInContext(GAME_SRC, ctx, { filename:'index.html' });
  // 描画と保存を止める（関数宣言は差し替えられる）
  vm.runInContext('render = function(){}; save = function(){}; toast = function(){};', ctx);
  // 本体の const / let / 関数を外から触れる窓口
  return vm.runInContext(`({
    get S(){ return S; }, CONFIG, ITEMS,
    newGame, hire, accept, haggle, refuse, sell, payDebt, endDay, price, dealOf
  })`, ctx);
}

/* ===== 戦略 =====
   値切るかどうかだけが違い、ほかの動き（売り方・出資の仕方・返済）は共通 */
const STRATEGIES = [
  { name:'相手の取引の性格を見て値切る（お人好しだけ）', haggle:(G, a) => a.deal === 'お人好し' },
  { name:'言い値で買い続ける',                           haggle:() => false },
  { name:'でたらめに値切る（半々）',                     haggle:() => Math.random() < 0.5 },
  { name:'毎回値切る',                                   haggle:() => true }
];

// 出資するときに手元に残しておく銀貨（戻ってきた品を買い取るため）。
// 勝率はこの値に敏感（0で下がり、200でほぼ全勝）。60 は v0.2.0 の完了報告の数値に近くなる値
const RESERVE = 60;

function sellAll(G){
  for (const k in G.ITEMS) if (G.S.inventory[k] > 0) G.sell(k, G.S.inventory[k]);
}

function playOne(G, strat){
  G.newGame();
  const S = () => G.S;
  for (let guard = 0; guard < 200 && !S().over; guard++){
    // 1. 買取の申し出に答える
    for (const o of S().offers.slice()){
      const a = S().adventurers.find(x => x.id === o.advId);
      if (strat.haggle(G, a)) G.haggle(o.id);
      if (S().gold < o.ask) sellAll(G);
      if (S().gold >= o.ask) G.accept(o.id); else G.refuse(o.id);
    }
    // 2. 倉庫の品はその日のうちに卸す
    sellAll(G);
    // 3. 返せるなら返す
    if (S().gold >= S().debt.amount){ G.payDebt(); break; }
    // 4. 腕の立つ順に、手元に余裕を残して出資する
    const idle = S().adventurers.filter(a => a.status === 'idle' && a.trust >= 2)
      .sort((x, y) => y.skill - x.skill);
    for (const a of idle){
      if (S().gold - a.plan.advance >= RESERVE) G.hire(a.id);
    }
    // 5. 一日を締める
    G.endDay();
  }
  return { win: S().over === 'win', rep: S().rep, day: S().day };
}

const G = makeGame();
const rows = [];
const t0 = Date.now();
for (const st of STRATEGIES){
  let wins = 0, repSum = 0, winDaySum = 0;
  for (let i = 0; i < RUNS; i++){
    const r = playOne(G, st);
    if (r.win){ wins++; winDaySum += r.day; }
    repSum += r.rep;
  }
  rows.push({ name:st.name, win:wins / RUNS, rep:repSum / RUNS, winDay: wins ? winDaySum / wins : NaN });
}

const pct = x => (x * 100).toFixed(1) + '%';
console.log(`Commenda 試算　各戦略 ${RUNS} 回　（借金 ${G.CONFIG.debtAmount}枚・期日 第${G.CONFIG.debtDue}日）\n`);
console.log('| 戦略 | 勝率 | 平均評判 | 完済した日の平均 |');
console.log('|---|---|---|---|');
for (const r of rows) console.log(`| ${r.name} | ${pct(r.win)} | ${r.rep.toFixed(1)} | ${isNaN(r.winDay) ? '—' : '第' + r.winDay.toFixed(1) + '日'} |`);
console.log(`\n（${((Date.now() - t0) / 1000).toFixed(1)}秒）`);
