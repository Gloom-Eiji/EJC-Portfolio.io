"use client";

import { useEffect, useRef, useState } from "react";

// "The Ride": an endless runner. The world is a grid of character cells;
// positions are in cells (x) and rows above the ground (y). Each sprite is
// drawn as text on a canvas.

const ROWS = 31;
const GROUND = 27; // row index of the ground line
const KNIGHT_X = 2;

// Horse & rider: ASCII art by pjp, with the lance shortened and the legs
// redrawn into a four-frame gallop. The horse faces right.
const RIDER_TOP = [
  String.raw`            ,;~;,  ))`,
  String.raw`               /\_`,
  String.raw`              (  /`,
  String.raw`              (()      ;,;`,
  String.raw`              | \\  ,,;;'(`,
];
const DUCK_TOP = [String.raw`             _(()~~,   ;,;`, String.raw`              |\\   ,,;;'(`];
const BODY = [
  String.raw`          __ _(  )m=((((((((((==========------`,
  String.raw`        /'  '\'()/~' ' /'\.)`,
  String.raw`     ,;(      )||     (`,
  String.raw`    ,;' \    /-(.;,   )`,
];
// Gallop cycle: stretch → land → legs under → gather (hind forward, fore folded back).
const LEGS = [
  [String.raw`        / /         \ \ `, String.raw`       / /           \ \ `, String.raw`      (_\             (_\ `],
  [String.raw`         ) /       ) /`, String.raw`        //         ||`, String.raw`       (_\         (_\ `],
  [String.raw`         )|        )|`, String.raw`         ||        ||`, String.raw`        (_\       (_\ `],
  [String.raw`          \ \      / /`, String.raw`           \ \    / /`, String.raw`           (_\  (_\ `],
];
const STAND_H = RIDER_TOP.length + BODY.length + 3; // 12 rows
const DUCK_H = DUCK_TOP.length + BODY.length + 3; // 9 rows

type Kind = "barrel" | "bale" | "stack" | "bird";
const OBSTACLES: Record<Kind, { art: string[]; w: number; h: number; lift: number }> = {
  barrel: { art: [" ____ ", "|====|", "|    |", "|====|"], w: 6, h: 4, lift: 0 },
  bale: { art: [".------.", "|//////|", "|//////|"], w: 8, h: 3, lift: 0 },
  stack: { art: [" .----. ", " |////| ", ".------.", "|//////|", "|//////|"], w: 8, h: 5, lift: 0 },
  bird: { art: ["\\   /", " \\v/ "], w: 5, h: 2, lift: 9.7 },
};
const BIRD_FLAP = [
  ["\\   /", " \\v/ "],
  ["     ", "--v--"],
];

type Obstacle = { kind: Kind; x: number };
type Dust = { x: number; y: number; life: number };
type Phase = "ready" | "running" | "over";

const JUMP_V = 60; // rows / s
const GRAVITY = 160; // rows / s²
const START_SPEED = 50; // cells / s
const MAX_SPEED = 105;
const BEST_KEY = "ride-best";

export default function HorseRunner() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [phase, setPhase] = useState<Phase>("ready");
  const [score, setScore] = useState(0);
  // This component only renders in the browser (loaded with ssr: false).
  const [best, setBest] = useState(() =>
    typeof window === "undefined" ? 0 : Number(localStorage.getItem(BEST_KEY) ?? 0) || 0,
  );
  const input = useRef({ jump: false, duck: false });
  const phaseRef = useRef<Phase>("ready");
  const startRef = useRef<() => void>(() => {});

  useEffect(() => {
    const canvas = canvasRef.current!;
    const ctx = canvas.getContext("2d")!;
    let cols = 140;
    let cw = 6;
    let ch = 10;
    let size = 10;
    let font = "monospace";
    let lastScore = -1;

    const world = {
      y: 0,
      vy: 0,
      ducking: false,
      speed: START_SPEED,
      dist: 0,
      t: 0,
      obstacles: [] as Obstacle[],
      dust: [] as Dust[],
      nextSpawn: 70,
    };

    const reset = () => {
      Object.assign(world, { y: 0, vy: 0, ducking: false, speed: START_SPEED, dist: 0, t: 0, obstacles: [], dust: [], nextSpawn: 70 });
      lastScore = -1;
      setScore(0);
    };

    const layout = () => {
      const w = canvas.parentElement!.clientWidth;
      cols = w < 600 ? 100 : 140;
      font = getComputedStyle(document.documentElement).getPropertyValue("--font-plex-mono").trim() || "monospace";
      ctx.font = `100px ${font}`;
      const ratio = ctx.measureText("M").width / 100 || 0.6;
      cw = w / cols;
      size = cw / ratio;
      ch = size * 1.08;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(ROWS * ch * dpr);
      canvas.style.height = `${ROWS * ch}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const text = (lines: string[], x: number, topRow: number, color: string) => {
      ctx.fillStyle = color;
      for (let i = 0; i < lines.length; i++) ctx.fillText(lines[i], x * cw, (topRow + i) * ch);
    };

    const HILLS = "      __        ___/\\__          _/\\_      ____/\\___       ";
    const PEBBLES = ".   ,     .      `   .    ,      .  ,       .     `   .  ";

    const draw = () => {
      const w = cols * cw;
      ctx.clearRect(0, 0, w, ROWS * ch);
      ctx.font = `${size}px ${font}`;
      ctx.textBaseline = "top";

      // sky: moon, stars, and slow parallax hills
      text([" _ ", "( )", " ‾ "], cols - 12, 2, "rgba(208,204,196,0.35)");
      for (const [sx, sy] of [[0.12, 3], [0.3, 1], [0.46, 5], [0.63, 2], [0.8, 6]]) text(["."], Math.floor(cols * sx), sy, "rgba(208,204,196,0.3)");
      const hillOff = (world.dist * 0.2) % HILLS.length;
      ctx.fillStyle = "rgba(208,204,196,0.14)";
      const hills = HILLS.repeat(Math.ceil(cols / HILLS.length) + 2);
      ctx.fillText(hills, -hillOff * cw, (GROUND - 3) * ch);

      // ground line + scrolling pebbles (same speed as the obstacles)
      ctx.fillStyle = "rgba(208,204,196,0.55)";
      ctx.fillRect(0, GROUND * ch + ch * 0.2, w, 1);
      const pebOff = world.dist % PEBBLES.length;
      ctx.fillStyle = "rgba(208,204,196,0.3)";
      ctx.fillText(PEBBLES.repeat(Math.ceil(cols / PEBBLES.length) + 2), -pebOff * cw, (GROUND + 0.8) * ch);

      // obstacles
      for (const o of world.obstacles) {
        const def = OBSTACLES[o.kind];
        const art = o.kind === "bird" ? BIRD_FLAP[Math.floor(world.t * 7) % 2] : def.art;
        text(art, o.x, GROUND - def.lift - def.h, o.kind === "bird" ? "#ebe6dc" : "rgba(208,204,196,0.8)");
      }

      // dust kicked up by the hooves
      for (const d of world.dust) {
        ctx.fillStyle = `rgba(208,204,196,${(d.life * 0.5).toFixed(2)})`;
        ctx.fillText(d.life > 0.5 ? "," : ".", d.x * cw, (GROUND - 0.6 - d.y) * ch);
      }

      // knight on horseback
      const onGround = world.y === 0;
      const running = phaseRef.current === "running";
      // Legs advance with distance travelled, so the gallop matches the ground speed.
      const frame = running && onGround ? Math.floor(world.dist / 3.2) % LEGS.length : running ? 0 : 1;
      const bob = running && onGround && (frame === 1 || frame === 3) ? 0.3 : 0;
      const top = world.ducking && onGround ? DUCK_TOP : RIDER_TOP;
      const sprite = [...top, ...BODY, ...LEGS[frame]];
      text(sprite, KNIGHT_X, GROUND - sprite.length - world.y - bob, phaseRef.current === "over" ? "rgba(208,204,196,0.45)" : "#ebe6dc");

      if (!running) {
        const msg = phaseRef.current === "ready" ? "PRESS SPACE / TAP TO RIDE" : "UNHORSED. SPACE / TAP TO RIDE AGAIN";
        ctx.font = `${size * 1.6}px ${font}`;
        const mw = ctx.measureText(msg).width;
        ctx.fillStyle = "#ebe6dc";
        ctx.fillText(msg, (w - mw) / 2, 9 * ch);
      }
    };

    // Two hitboxes, a little inset for fairness: legs (low, narrow) and
    // body + rider (higher, wider). The lance is decorative and never collides.
    const hit = () => {
      const ducking = world.ducking && world.y === 0;
      const boxes = [
        { x0: KNIGHT_X + 7, x1: KNIGHT_X + 22, y0: world.y + 0.2, y1: world.y + 3.4 },
        { x0: KNIGHT_X + 5, x1: KNIGHT_X + 27, y0: world.y + 3.4, y1: world.y + (ducking ? DUCK_H : STAND_H) - 0.4 },
      ];
      return world.obstacles.some((o) => {
        const d = OBSTACLES[o.kind];
        const ox0 = o.x + 0.5;
        const ox1 = o.x + d.w - 0.5;
        const oy0 = d.lift + 0.15;
        const oy1 = d.lift + d.h - 0.25;
        return boxes.some((b) => b.x0 < ox1 && b.x1 > ox0 && b.y0 < oy1 && b.y1 > oy0);
      });
    };

    const spawn = () => {
      const r = Math.random();
      const kind: Kind = world.dist > 400 && r < 0.27 ? "bird" : r < 0.55 ? "barrel" : r < 0.8 ? "bale" : "stack";
      world.obstacles.push({ kind, x: cols + 2 });
      world.nextSpawn = world.dist + world.speed * (0.85 + Math.random() * 0.9) + 18;
    };

    let raf = 0;
    let last = performance.now();
    const step = (now: number) => {
      raf = requestAnimationFrame(step);
      const dt = Math.min(1 / 30, (now - last) / 1000);
      last = now;
      if (phaseRef.current === "running" && !document.hidden) {
        world.t += dt;
        world.speed = Math.min(MAX_SPEED, START_SPEED + world.t * 1.2);
        const dx = world.speed * dt;
        world.dist += dx;

        if (input.current.jump && world.y === 0) world.vy = JUMP_V;
        input.current.jump = false;
        world.ducking = input.current.duck;
        if (world.y > 0 || world.vy > 0) {
          // holding duck mid-air drops you faster
          world.vy -= GRAVITY * (input.current.duck ? 2.2 : 1) * dt;
          world.y = Math.max(0, world.y + world.vy * dt);
          if (world.y === 0) world.vy = 0;
        }

        for (const o of world.obstacles) o.x -= dx + (o.kind === "bird" ? 12 * dt : 0);
        world.obstacles = world.obstacles.filter((o) => o.x > -12);
        if (world.dist >= world.nextSpawn) spawn();

        if (world.y === 0 && Math.random() < dt * 18) world.dust.push({ x: KNIGHT_X + 6 + Math.random() * 3, y: 0, life: 1 });
        for (const d of world.dust) {
          d.x -= dx * 0.6;
          d.y += dt * 2;
          d.life -= dt * 1.8;
        }
        world.dust = world.dust.filter((d) => d.life > 0);

        // Only re-render React when the visible score actually changes.
        const sc = Math.floor(world.dist / 8);
        if (sc !== lastScore) {
          lastScore = sc;
          setScore(sc);
        }
        if (hit()) {
          phaseRef.current = "over";
          setPhase("over");
          setBest((b) => {
            const nb = Math.max(b, sc);
            localStorage.setItem(BEST_KEY, String(nb));
            return nb;
          });
        }
      }
      draw();
    };

    const start = () => {
      if (phaseRef.current !== "running") {
        reset();
        phaseRef.current = "running";
        setPhase("running");
      }
    };
    startRef.current = start;

    const onKey = (e: KeyboardEvent) => {
      const k = e.key;
      if (k === " " || k === "ArrowUp" || k === "w" || k === "W") {
        e.preventDefault();
        if (phaseRef.current !== "running") start();
        else input.current.jump = true;
      } else if (k === "ArrowDown" || k === "s" || k === "S") {
        e.preventDefault();
        input.current.duck = true;
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === "ArrowDown" || e.key === "s" || e.key === "S") input.current.duck = false;
    };
    const onTap = () => {
      if (phaseRef.current !== "running") start();
      else input.current.jump = true;
    };

    layout();
    raf = requestAnimationFrame(step);
    window.addEventListener("resize", layout);
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKeyUp);
    canvas.addEventListener("pointerdown", onTap);
    document.fonts?.ready.then(layout);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", layout);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKeyUp);
      canvas.removeEventListener("pointerdown", onTap);
    };
  }, []);

  const startOrJump = () => {
    if (phaseRef.current !== "running") startRef.current();
    else input.current.jump = true;
  };

  return (
    <div>
      <div className="mb-3 flex items-center justify-between font-mono text-xs uppercase tracking-[0.18em]">
        <span className="text-bone">Score {String(score).padStart(5, "0")}</span>
        <span className="text-ash">Best {String(Math.max(best, phase === "over" ? score : 0)).padStart(5, "0")}</span>
      </div>
      <div className="engraved overflow-hidden bg-void px-2 py-3">
        <canvas
          ref={canvasRef}
          className="block w-full touch-none select-none"
          role="img"
          aria-label="Endless runner: a lance-bearing knight on a galloping horse jumps barrels and hay bales and ducks under birds."
        />
      </div>
      <div className="mt-4 grid grid-cols-2 gap-2">
        <button
          type="button"
          data-autofocus
          onPointerDown={(e) => {
            e.preventDefault();
            startOrJump();
          }}
          onKeyDown={(e) => e.key === "Enter" && startOrJump()}
          className="border border-[var(--rule-strong)] px-4 py-3 font-mono text-xs uppercase tracking-[0.2em] text-bone transition-colors hover:border-bone active:bg-bone active:text-void"
        >
          {phase === "running" ? "Jump ↑" : "Ride ↵"}
        </button>
        <button
          type="button"
          onPointerDown={(e) => {
            e.preventDefault();
            input.current.duck = true;
          }}
          onPointerUp={() => (input.current.duck = false)}
          onPointerLeave={() => (input.current.duck = false)}
          onPointerCancel={() => (input.current.duck = false)}
          className="border border-[var(--rule-strong)] px-4 py-3 font-mono text-xs uppercase tracking-[0.2em] text-bone transition-colors hover:border-bone active:bg-bone active:text-void"
        >
          Duck ↓ (hold)
        </button>
      </div>
      <p className="mt-3 flex flex-wrap justify-between gap-2 font-mono text-[0.65rem] text-ash-dim">
        <span>Space / ↑ to jump · hold ↓ to duck under birds · tap the field to jump on touch screens</span>
        <span>Horse &amp; rider art by pjp</span>
      </p>
    </div>
  );
}
