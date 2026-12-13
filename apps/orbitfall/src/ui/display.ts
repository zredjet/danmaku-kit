import { sectors, type Flight } from "../runtime/flight.ts";
import type { Images } from "../view/field.ts";
import { icon, logo } from "./logo.ts";

export type Screen = "title" | "practice" | "guide" | "playing" | "ending" | "paused" | "result";
export type Action = "campaign" | "practice" | "guide" | "title" | "resume" | "retry" | "next" | "replay" | "result" | number;
type Choice = [Action, string, string];
export const find = (selector: string) => document.querySelector<HTMLElement>(selector)!;
const digits = (n: number) => String(n).padStart(8, "0");

function setText(el: HTMLElement, text: string): void {
  if (el.textContent !== text) el.textContent = text;
}

const guide = `
  <div><kbd>↑ ↓ ← →</kbd>移動</div>
  <div><kbd>Z</kbd>ショット（押し続けて連射）</div>
  <div><kbd>Shift</kbd>低速移動・当たり判定を表示</div>
  <div><kbd>X</kbd>ボム（全弾消去・攻撃・一時無敵）</div>
  <div><kbd>Esc / P</kbd>一時停止・再開</div>
  <div><kbd>M</kbd>効果音の切り替え</div>
  <br>ドラッグでも移動と連射ができます。<br>
  自機の中心を守り、敵弾をかすめて <b>GRAZE</b> を稼ごう。<br>
  各面は残機 3、ボム 2 で開始。得点は次の面へ。`;

export class Display {
  readonly #images: Images;
  readonly #select: (action: Action) => void;
  readonly #hover: () => void;
  readonly #list = find("#choices");
  readonly #panel = find("#panel");
  readonly #score = find("#score");
  readonly #graze = find("#graze");
  readonly #lives = find("#lives");
  readonly #bombs = find("#bombs");
  readonly #health = find("#boss");
  readonly #bar = find("#boss i");
  readonly #notice = find("#notice");
  #choices: Choice[] = [];
  #index = 0;
  #best = 0;

  constructor(images: Images, select: (action: Action) => void, hover: () => void) {
    this.#images = images;
    this.#select = select;
    this.#hover = hover;
    for (const el of document.querySelectorAll(".logo")) el.innerHTML = logo;
    try {
      this.#best = Number(localStorage.getItem("orbitfall.best")) || 0;
    } catch { /* ストレージが無効でもプレイできる。 */ }
    this.#lives.innerHTML = "<i></i>".repeat(3);
    this.#bombs.innerHTML = "<i></i>".repeat(2);
  }

  show(screen: Screen, flight?: Flight): void {
    const inGame = !!flight;
    find("#app").classList.toggle("in-game", inGame);
    find("#scene").style.backgroundImage = this.#art(flight?.sector.art ?? "title");
    find("#play").hidden = !inGame;
    find("#pause").hidden = screen !== "playing";
    this.#panel.hidden = screen === "playing" || screen === "ending";
    this.#panel.dataset.screen = screen;
    if (flight) {
      find("#app").style.setProperty("--sector", flight.sector.color);
      find("#mode").textContent = flight.replaying ? "REPLAY" : flight.route === "practice" ? "PRACTICE" : "STAGE";
      find("#sector").textContent = "0" + (flight.index + 1);
      find("#region").innerHTML = flight.sector.title + "<br>" + flight.sector.name;
      [...find("#track").children].forEach((el, i) => el.classList.toggle("lit", i <= flight.index));
      find("#boss b").textContent = flight.boss.enemy.slice(6).toUpperCase();
      if (screen === "result" && flight.route === "campaign" && flight.score > this.#best) {
        this.#best = flight.score;
        try { localStorage.setItem("orbitfall.best", String(this.#best)); } catch { /* 一時記録 */ }
      }
      find("#record").textContent = digits(this.#best);
      this.hud(flight);
    }
    if (this.#panel.hidden) return;
    find("#best b").textContent = digits(this.#best);
    const back: Choice = ["title", "TITLE", "タイトルへ"];
    const retry: Choice = ["retry", "RETRY", "この面を再挑戦"];
    const practice: Choice = ["practice", "PRACTICE", "ステージ選択"];
    switch (screen) {
      case "title":
        this.#menu("", "", "", [["campaign", "CAMPAIGN", "全 3 面を攻略"], practice, ["guide", "HOW TO PLAY", "操作説明"]]);
        break;
      case "practice":
        this.#menu("PRACTICE", "STAGE SELECT", "練習するステージを選択", [
          ...sectors.map((s, i): Choice => [i, "0" + (i + 1) + "　" + s.title, s.name]), back,
        ]);
        break;
      case "guide":
        this.#menu("FLIGHT MANUAL", "HOW TO PLAY", guide, [back]);
        break;
      case "paused":
        this.#menu(flight!.sector.name, "PAUSED", "", [
          ["resume", "RESUME", "再開"],
          flight!.replaying ? ["result", "EXIT REPLAY", "結果へ戻る"] : retry,
          flight!.route === "practice" ? practice : back,
        ]);
        break;
      case "result": {
        const run = flight!;
        const training = run.route === "practice";
        const complete = run.cleared && !training && !run.canAdvance;
        const title = complete ? "ALL CLEAR" : run.cleared ? "STAGE CLEAR" : "GAME OVER";
        const info = complete ? "炉心停止を確認。全 3 面を攻略しました。" : run.sector.name;
        const result = `SCORE　<b>${digits(run.score)}</b><br>この面の撃破　${run.kills}　 /　GRAZE　${run.frame!.state.features!.grazeCount}`;
        this.#menu(info, title, result, [
          run.canAdvance ? ["next", "NEXT STAGE", sectors[run.index + 1]!.name] : complete ? ["campaign", "PLAY AGAIN", "最初から"] : retry,
          ["replay", "REPLAY", "この面を再生"],
          training ? practice : back,
        ]);
        break;
      }
    }
  }

  hud(flight: Flight): void {
    const state = flight.frame?.state;
    setText(this.#score, digits(flight.score));
    setText(this.#graze, String(state?.features?.grazeCount ?? 0).padStart(4, "0"));
    this.#stock(this.#lives, state?.player.lives ?? 3);
    this.#stock(this.#bombs, state?.features?.bombCount ?? 2);
    this.#health.hidden = !flight.bossHp;
    if (flight.bossHp) this.#bar.style.transform = "scaleX(" + flight.bossHp / flight.bossMax + ")";
    const remaining = flight.bossTick - (flight.frame?.tick ?? -1);
    const warning = remaining > 0 && remaining <= flight.boss.warningTicks;
    this.#notice.hidden = !warning && flight.tick >= 80;
    if (!this.#notice.hidden) {
      this.#notice.classList.toggle("alert", warning);
      setText(find("#notice small"), warning ? "WARNING" : "STAGE 0" + (flight.index + 1));
      setText(find("#notice strong"), warning ? flight.boss.enemy.slice(6).toUpperCase() : flight.sector.title);
      this.#notice.style.opacity = String(warning ? Math.min(1, remaining / 20) : Math.min(1, (80 - flight.tick) / 24));
    }
  }

  move(delta: number): void {
    this.#highlight((this.#index + delta + this.#choices.length) % this.#choices.length);
  }

  confirm(): void {
    this.#select(this.#choices[this.#index]![0]);
  }

  #stock(el: HTMLElement, count: number): void {
    if (el.dataset.count === String(count)) return;
    el.dataset.count = String(count);
    el.setAttribute("aria-label", String(count));
    [...el.children].forEach((child, i) => child.classList.toggle("spent", i >= count));
  }

  #art(key: string): string {
    const image = this.#images.get("art." + key);
    return image ? 'url("' + image.src + '")' : "none";
  }

  #menu(label: string, title: string, details: string, choices: Choice[]): void {
    find("#heading").innerHTML = `<small>${label}</small><strong>${title}</strong>`;
    find("#details").innerHTML = details;
    this.#choices = choices;
    this.#index = -1;
    this.#list.replaceChildren();
    choices.forEach(([action, name, caption], i) => {
      const btn = document.createElement("button");
      btn.dataset.action = String(action);
      const glyph = this.#panel.dataset.screen === "title" ? icon(i) : "";
      btn.innerHTML = `${glyph}<strong>${name}</strong><span>${caption}</span>`;
      if (typeof action === "number") {
        const preview = document.createElement("div");
        preview.className = "preview";
        preview.style.backgroundImage = this.#art(sectors[action]!.art);
        btn.prepend(preview);
      }
      btn.onclick = () => this.#select(action);
      btn.onpointermove = btn.onfocus = () => this.#highlight(i);
      this.#list.append(btn);
    });
    this.#highlight(0);
  }

  #highlight(index: number): void {
    if (this.#index === index) return;
    if (this.#index !== -1) this.#hover();
    this.#index = index;
    [...this.#list.children].forEach((el, i) => el.classList.toggle("selected", i === index));
  }
}
