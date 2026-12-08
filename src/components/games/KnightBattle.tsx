"use client";

import { useCallback, useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  act,
  canBless,
  ENEMIES,
  FIRE,
  hasRelic,
  KNIGHT,
  newBattle,
  nextRound,
  RELICS,
  ROUNDS,
  SPRITES,
  type Action,
  type BattleState,
  type Fx,
} from "./battle";

const strip = (s: string) => s.replace(/^\n/, "");

// Sprites differ a lot in size (the imp is 4 rows, the dragon 76 columns),
// so each gets its own type size.
const ENEMY_SIZE: Record<BattleState["enemy"]["kind"], string> = {
  goblin: "text-[0.62rem] leading-[1.15] sm:text-xs",
  imp: "text-xs leading-[1.3] sm:text-base",
  mage: "text-[0.42rem] leading-[1.1] sm:text-[0.58rem]",
  dragon: "text-[0.42rem] leading-[1.12] sm:text-[0.56rem]",
};

function Bar({ value, max, label }: { value: number; max: number; label: string }) {
  const cells = 16;
  const filled = Math.round((value / max) * cells);
  return (
    <div>
      <div className="flex justify-between font-mono text-[0.65rem] uppercase tracking-wider text-ash">
        <span>{label}</span>
        <span className="text-bone">
          {value}/{max}
        </span>
      </div>
      <p className="mt-1 font-mono text-xs tracking-[0.08em] text-bone" aria-hidden>
        [{"█".repeat(filled)}
        <span className="text-ash-dim">{"░".repeat(cells - filled)}</span>]
      </p>
    </div>
  );
}

function FloatingFx({ fx, target }: { fx: Fx[]; target: Fx["target"] }) {
  return (
    <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex justify-center" aria-hidden>
      <AnimatePresence>
        {fx
          .filter((f) => f.target === target)
          .map((f, i) => (
            <motion.span
              key={f.id}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: [0, 1, 1, 0], y: -28 - i * 14 }}
              transition={{ duration: 1.2, ease: "easeOut" }}
              className={`absolute font-mono text-sm ${
                f.tone === "heal"
                  ? "text-[#9fc79a]"
                  : f.tone === "crit"
                    ? "text-gilt"
                    : f.tone === "block" || f.tone === "miss"
                      ? "text-ash"
                      : "text-[#d08a7a]"
              }`}
            >
              {f.text}
            </motion.span>
          ))}
      </AnimatePresence>
    </div>
  );
}

type Command = { a: Action; label: string; key: string; hint: string; disabled?: boolean; accent?: boolean };

export default function KnightBattle() {
  const [s, setS] = useState<BattleState>(() => newBattle());
  const [shake, setShake] = useState<{ who: "player" | "enemy"; n: number } | null>(null);

  const play = useCallback(
    (a: Action) => {
      const next = act(s, a);
      if (next === s) return;
      setS(next);
      const hitPlayer = next.player.hp < s.player.hp;
      const hitEnemy = next.enemy.hp < s.enemy.hp;
      if (hitEnemy) setShake({ who: "enemy", n: next.seq });
      if (hitPlayer) window.setTimeout(() => setShake({ who: "player", n: next.seq + 1 }), 220);
    },
    [s],
  );

  const advance = useCallback(() => setS((cur) => (cur.phase === "round-won" ? nextRound(cur) : newBattle())), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const k = e.key.toLowerCase();
      if (s.phase === "choose") {
        if (k === "1" || k === "a") play("attack");
        else if (k === "2" || k === "d") play("defend");
        else if (k === "3" || k === "h") play("heal");
        else if (k === "4" || k === "c") play("cloak");
        else if (k === "5" || k === "b") play("bless");
      } else if (k === "enter" || k === " ") {
        e.preventDefault();
        advance();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [s, play, advance]);

  const def = ENEMIES[s.enemy.kind];
  const isBoss = s.enemy.kind === "dragon";
  const p = s.player;
  const fireballNow = isBoss && s.log.slice(-4).some((l) => l.includes("FIREBALL"));

  const commands: Command[] = [
    p.blessed
      ? { a: "attack", label: "Smite", key: "1 / A", hint: "Blessed strike ×1.5", accent: true }
      : { a: "attack", label: "Attack", key: "1 / A", hint: "6–10 dmg, may crit" },
    { a: "defend", label: "Defend", key: "2 / D", hint: "Block most damage, riposte next" },
    {
      a: "heal",
      label: "Heal",
      key: "3 / H",
      hint: `${p.flasks} flask${p.flasks === 1 ? "" : "s"} left${hasRelic(s, "greaterHeal") ? " · greater" : ""}`,
      disabled: p.flasks === 0,
    },
  ];
  if (hasRelic(s, "cloak")) commands.push({ a: "cloak", label: "Cloak", key: "4 / C", hint: "Pick when fire is coming: no burn" });
  if (canBless(s)) commands.push({ a: "bless", label: "Bless", key: "5 / B", hint: "Free action: next attack is a Smite", accent: true });

  const reward = s.phase === "round-won" || s.phase === "victory" ? s.reward : null;

  return (
    <div>
      {/* Round track */}
      <ol className="mb-5 flex items-center gap-2 font-mono text-[0.65rem] uppercase tracking-wider" aria-label="Rounds">
        {Array.from({ length: ROUNDS }).map((_, i) => {
          const r = i + 1;
          const done = r < s.round || (r === s.round && (s.phase === "round-won" || s.phase === "victory"));
          return (
            <li
              key={r}
              aria-current={r === s.round ? "step" : undefined}
              className={`flex-1 border px-2 py-1.5 text-center ${
                r === s.round ? "border-bone text-bone" : done ? "border-[var(--rule)] text-ash line-through" : "border-[var(--rule)] text-ash-dim"
              }`}
            >
              {r === ROUNDS ? "Boss" : `Round ${r}`}
            </li>
          );
        })}
      </ol>

      {/* Arena */}
      <div className="engraved relative overflow-hidden bg-void px-3 pb-4 pt-10 sm:px-6">
        <div className={`grid items-end gap-2 ${isBoss ? "grid-cols-1 sm:grid-cols-[auto_minmax(0,1fr)]" : "grid-cols-2"}`}>
          <div className={`relative ${isBoss ? "order-2 sm:order-1" : ""}`}>
            <FloatingFx fx={s.fx} target="player" />
            <motion.pre
              key={shake?.who === "player" ? shake.n : "p"}
              animate={shake?.who === "player" ? { x: [0, -6, 6, -3, 0] } : {}}
              transition={{ duration: 0.35 }}
              className={`font-mono text-[0.42rem] leading-[1.1] sm:text-[0.58rem] ${
                p.blessed
                  ? "text-gilt"
                  : p.guarding
                    ? "text-gilt"
                    : s.phase === "defeat"
                      ? "text-ash-dim"
                      : "text-bone"
              }`}
              aria-hidden
            >
              {strip(KNIGHT)}
            </motion.pre>
          </div>
          <div className={`relative flex justify-end ${isBoss ? "order-1 sm:order-2" : ""}`}>
            <FloatingFx fx={s.fx} target="enemy" />
            <div className="flex items-end overflow-hidden">
              <motion.pre
                key={shake?.who === "enemy" ? shake.n : "e"}
                animate={shake?.who === "enemy" ? { x: [0, 6, -6, 3, 0] } : {}}
                transition={{ duration: 0.35 }}
                className={`whitespace-pre font-mono ${ENEMY_SIZE[s.enemy.kind]} ${
                  s.enemy.hp <= 0
                    ? "text-ash-dim opacity-40"
                    : s.enemy.charging
                      ? "animate-pulse text-[#e0a37a]"
                      : s.enemy.enraged
                        ? "text-[#d08a7a]"
                        : "text-bone"
                }`}
                aria-hidden
              >
                {strip(SPRITES[s.enemy.kind])}
              </motion.pre>
            </div>
          </div>
        </div>
        {fireballNow && (
          <p className="mt-2 text-center font-mono text-xs tracking-[0.3em] text-[#d08a7a]" aria-hidden>
            {FIRE} {FIRE}
          </p>
        )}

        <div className="mt-5 grid grid-cols-2 gap-6 border-t border-[var(--rule)] pt-4">
          <div>
            <Bar value={p.hp} max={p.maxHp} label="Knight" />
            <p className="mt-2 font-mono text-[0.65rem] text-ash">
              Flasks {"♦".repeat(p.flasks)}
              {p.guarding && <span className="ml-2 text-gilt">guarding</span>}
              {p.riposte && !p.guarding && <span className="ml-2 text-gilt">riposte ready</span>}
              {p.blessed && <span className="ml-2 text-gilt">blessed</span>}
              {p.hexed && <span className="ml-2 text-[#b49ad6]">hexed</span>}
              {p.burn > 0 && <span className="ml-2 text-[#d08a7a]">burning {p.burnDmg}×{p.burn}</span>}
            </p>
            {p.relics.length > 0 && (
              <p className="mt-1 font-mono text-[0.6rem] uppercase tracking-wider text-gilt/80">
                {p.relics.map((r) => RELICS[r].name).join(" · ")}
              </p>
            )}
          </div>
          <div>
            <Bar value={s.enemy.hp} max={s.enemy.max} label={def.name} />
            <p className="mt-2 font-mono text-[0.65rem] text-ash">
              {def.epithet}
              {s.enemy.charging && <span className="ml-2 text-[#e0a37a]">gathering fire!</span>}
              {s.enemy.enraged && <span className="ml-2 text-[#d08a7a]">enraged</span>}
              {s.enemy.shielded && <span className="ml-2 text-gilt">warded</span>}
              {s.enemy.kind === "mage" && s.enemy.heals > 0 && <span className="ml-2 text-ash-dim">mended {s.enemy.heals}/2</span>}
            </p>
          </div>
        </div>

        {/* Relic pop-up */}
        <AnimatePresence>
          {reward && (
            <motion.div
              key={reward}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="absolute inset-0 z-20 flex items-center justify-center bg-void/85 p-4 backdrop-blur-[2px]"
              role="dialog"
              aria-label={`Relic acquired: ${RELICS[reward].name}`}
            >
              <motion.div
                initial={{ scale: 0.92, y: 12 }}
                animate={{ scale: 1, y: 0 }}
                transition={{ type: "spring", stiffness: 260, damping: 22 }}
                className="engraved w-full max-w-sm bg-crypt p-5 text-center"
              >
                <p className="label text-gilt">✦ Relic acquired ✦</p>
                <pre className="mx-auto mt-3 inline-block text-left font-mono text-xs leading-[1.15] text-gilt" aria-hidden>
                  {strip(RELICS[reward].icon)}
                </pre>
                <h3 className="mt-3 font-serif text-3xl leading-tight text-parchment">{RELICS[reward].name}</h3>
                <p className="mt-2 text-base leading-snug text-bone">{RELICS[reward].effect}</p>
                <p className="mt-1 font-mono text-[0.6rem] uppercase tracking-wider text-ash-dim">
                  Taken from the {ENEMIES[RELICS[reward].from].name}
                </p>
                {s.phase === "round-won" && (
                  <button
                    type="button"
                    data-autofocus
                    onClick={advance}
                    className="mt-5 border border-bone bg-bone px-4 py-2.5 font-mono text-xs uppercase tracking-[0.18em] text-void transition-colors hover:bg-transparent hover:text-bone"
                  >
                    {s.round + 1 === ROUNDS ? "Face the dragon ↵" : "Onward ↵"}
                  </button>
                )}
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Log */}
      <div className="mt-4 h-32 overflow-hidden border border-[var(--rule)] bg-void p-3 font-mono text-[0.7rem] leading-relaxed" aria-live="polite">
        {s.log.slice(-5).map((l, i, arr) => (
          <p key={`${s.seq}-${i}`} className={i === arr.length - 1 ? "text-bone" : "text-ash-dim"}>
            &gt; {l}
          </p>
        ))}
      </div>
      <p className="mt-1.5 text-right font-mono text-[0.6rem] text-ash-dim">
        Knight art by b&apos;ger{s.enemy.kind === "mage" ? " · Sorcerer art by hjm" : ""}
      </p>

      {/* Commands */}
      {s.phase === "choose" ? (
        <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label="Your move">
          {commands.map((c, i) => (
            <button
              key={c.a}
              type="button"
              data-autofocus={i === 0 ? true : undefined}
              onClick={() => play(c.a)}
              disabled={c.disabled}
              className={`group min-w-[7.5rem] flex-1 border px-2 py-3 text-left transition-colors hover:border-bone hover:bg-bone hover:text-void disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent disabled:hover:text-bone ${
                c.accent ? "border-gilt/70 text-gilt" : "border-[var(--rule-strong)]"
              }`}
            >
              <span className="flex items-baseline justify-between">
                <span className="font-serif text-xl leading-none">{c.label}</span>
                <span className="font-mono text-[0.6rem] text-ash group-hover:text-void/60">{c.key}</span>
              </span>
              <span className="mt-1.5 block font-mono text-[0.6rem] leading-snug text-ash group-hover:text-void/70">{c.hint}</span>
            </button>
          ))}
        </div>
      ) : (
        !(reward && s.phase === "round-won") && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border border-[var(--rule-strong)] p-4">
            <p className="font-serif text-xl text-parchment">
              {s.phase === "round-won"
                ? "Victory. The road continues."
                : s.phase === "victory"
                  ? "The Elder Dragon is slain. You have walked the whole Gauntlet."
                  : "Defeat. Rise, knight, and try again."}
            </p>
            <button
              type="button"
              data-autofocus
              onClick={advance}
              className="border border-bone bg-bone px-4 py-2.5 font-mono text-xs uppercase tracking-[0.18em] text-void transition-colors hover:bg-transparent hover:text-bone"
            >
              {s.phase === "round-won" ? "Next foe ↵" : "Play again ↵"}
            </button>
          </div>
        )
      )}
    </div>
  );
}
