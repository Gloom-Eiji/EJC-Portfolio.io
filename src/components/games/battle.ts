// Turn-based logic for "The Gauntlet". Pure functions: given a state and an
// action, return the next state. Randomness comes from Math.random, called
// from event handlers (never inside a React updater).

export type EnemyKind = "goblin" | "imp" | "mage" | "dragon";
export type Action = "attack" | "defend" | "heal";
export type Phase = "choose" | "round-won" | "victory" | "defeat";

type EnemyDef = {
  name: string;
  epithet: string;
  hp: number;
  dmg: [number, number];
  trait: string;
};

export const ENEMIES: Record<EnemyKind, EnemyDef> = {
  goblin: { name: "Goblin", epithet: "Cutpurse of the Low Roads", hp: 18, dmg: [3, 6], trait: "Frenzied: sometimes strikes twice." },
  imp: {
    name: "Demonic Cat Imp",
    epithet: "Familiar of the Ninth Circle",
    hp: 20,
    dmg: [2, 4],
    trait: "Hurls fireballs that burn for 2 each turn (a flask douses them) and raises wards that blunt your blade.",
  },
  mage: {
    name: "Evil Sorcerer",
    epithet: "Weaver of Hexes",
    hp: 16,
    dmg: [4, 7],
    trait: "Spells slip past a raised shield, hexes weaken you, and he can mend his own wounds, but only twice.",
  },
  dragon: { name: "Ashen Wyrm", epithet: "The Last Gate", hp: 64, dmg: [5, 8], trait: "Draws breath before it burns, so defend when it inhales. Enraged when wounded." },
};

export const PLAYER_MAX = 34;
export const FLASKS = 3;
export const ROUNDS = 4; // three skirmishes, then the dragon

export type Fx = { id: number; target: "player" | "enemy"; text: string; tone: "hit" | "heal" | "block" | "miss" | "crit" };

export type BattleState = {
  round: number;
  phase: Phase;
  player: { hp: number; flasks: number; guarding: boolean; riposte: boolean; hexed: boolean; burn: number };
  enemy: {
    kind: EnemyKind;
    hp: number;
    max: number;
    charging: boolean;
    enraged: boolean;
    turns: number;
    shielded: boolean; // imp ward: blunts your next attack
    heals: number; // sorcerer self-heals used (max 2)
  };
  log: string[];
  fx: Fx[];
  seq: number;
};

const rand = (a: number, b: number) => a + Math.floor(Math.random() * (b - a + 1));
const chance = (p: number) => Math.random() < p;

function spawn(round: number, prev?: EnemyKind): BattleState["enemy"] {
  let kind: EnemyKind;
  if (round >= ROUNDS) kind = "dragon";
  else {
    const pool: EnemyKind[] = ["goblin", "imp", "mage"];
    const options = pool.filter((k) => k !== prev);
    kind = options[rand(0, options.length - 1)];
  }
  const max = ENEMIES[kind].hp;
  return { kind, hp: max, max, charging: false, enraged: false, turns: 0, shielded: false, heals: 0 };
}

export function newBattle(): BattleState {
  const enemy = spawn(1);
  return {
    round: 1,
    phase: "choose",
    player: { hp: PLAYER_MAX, flasks: FLASKS, guarding: false, riposte: false, hexed: false, burn: 0 },
    enemy,
    log: [`A ${ENEMIES[enemy.kind].name} bars the road. ${ENEMIES[enemy.kind].trait}`],
    fx: [],
    seq: 0,
  };
}

export function act(s: BattleState, action: Action): BattleState {
  if (s.phase !== "choose") return s;
  const p = { ...s.player };
  const e = { ...s.enemy };
  const def = ENEMIES[e.kind];
  const log: string[] = [];
  const fx: Fx[] = [];
  let seq = s.seq;
  const push = (f: Omit<Fx, "id">) => fx.push({ ...f, id: ++seq });

  // ---- Your move ----
  p.guarding = false;
  if (action === "attack") {
    let dmg = rand(5, 9) + (p.riposte ? 4 : 0);
    const crit = chance(0.15);
    if (crit) dmg *= 2;
    if (p.hexed) dmg = Math.ceil(dmg / 2);
    let warded = 0;
    if (e.shielded) {
      warded = Math.round(dmg * 0.7);
      dmg -= warded;
      e.shielded = false;
    }
    e.hp = Math.max(0, e.hp - dmg);
    log.push(
      `${crit ? "A critical blow! " : ""}${p.riposte ? "Riposte! " : ""}You strike the ${def.name} for ${dmg}.${p.hexed ? " (hexed: halved)" : ""}${warded ? ` Its ward absorbs ${warded} and shatters.` : ""}`,
    );
    push({ target: "enemy", text: `-${dmg}`, tone: crit ? "crit" : warded ? "block" : "hit" });
    p.riposte = false;
    p.hexed = false;
  } else if (action === "defend") {
    p.guarding = true;
    p.riposte = true;
    log.push("You raise your shield and wait for an opening.");
  } else {
    if (p.flasks <= 0) {
      log.push("Your flasks are empty. You waste a breath fumbling for one.");
    } else {
      const amt = Math.min(PLAYER_MAX - p.hp, rand(9, 13));
      p.hp += amt;
      p.flasks -= 1;
      const doused = p.burn > 0;
      p.burn = 0;
      log.push(`You drink a crimson flask: +${amt} HP.${doused ? " The flames are doused." : ""} (${p.flasks} left)`);
      push({ target: "player", text: `+${amt}`, tone: "heal" });
    }
  }

  // ---- Enemy falls? ----
  if (e.hp <= 0) {
    const last = s.round >= ROUNDS;
    log.push(last ? "The Ashen Wyrm crashes down. The gate is open." : `The ${def.name} falls.`);
    return finish(s, { ...s, player: p, enemy: e, phase: last ? "victory" : "round-won", fx, seq }, log);
  }

  // ---- Enemy move ----
  e.turns += 1;
  const hit = (base: number, label: string, pierce = 0.7) => {
    let dmg = base + (e.enraged ? 2 : 0);
    if (p.guarding) {
      const blocked = Math.round(dmg * pierce);
      dmg -= blocked;
      push({ target: "player", text: dmg > 0 ? `-${dmg}` : "block", tone: dmg > 0 ? "hit" : "block" });
      log.push(`${label} Your shield absorbs ${blocked}${dmg > 0 ?  `, you take ${dmg}` : ""}.`);
    } else {
      push({ target: "player", text: `-${dmg}`, tone: "hit" });
      log.push(`${label} You take ${dmg}.`);
    }
    p.hp = Math.max(0, p.hp - dmg);
  };

  switch (e.kind) {
    case "goblin": {
      hit(rand(...def.dmg), "The goblin slashes.");
      if (chance(0.25) && p.hp > 0) hit(rand(2, 4), "In a frenzy, it slashes again!");
      break;
    }
    case "imp": {
      if (!e.shielded && chance(0.3)) {
        e.shielded = true;
        log.push("The imp hisses and conjures a ward of hellfire. Your next blow will be blunted.");
      } else if (chance(0.5)) {
        hit(rand(2, 4), "The imp hurls a fireball!");
        if (p.hp > 0) {
          if (p.guarding && chance(0.5)) {
            log.push("Your shield turns the flames aside before they catch.");
          } else {
            p.burn = 3;
            log.push("You catch fire: 2 damage each turn for 3 turns.");
          }
        }
      } else {
        hit(rand(...def.dmg), "The imp rakes you with its claws.");
      }
      break;
    }
    case "mage": {
      // Self-heal: only when badly hurt, at most twice, and never to full.
      if (e.hp <= e.max * 0.5 && e.heals < 2 && chance(0.4)) {
        const amt = Math.min(e.max - e.hp, rand(3, 5));
        e.hp += amt;
        e.heals += 1;
        push({ target: "enemy", text: `+${amt}`, tone: "heal" });
        log.push(`The sorcerer draws on dark arts and mends ${amt} HP.${e.heals === 2 ? " His reserves look spent." : ""}`);
      } else if (chance(0.3)) {
        p.hexed = true;
        log.push("The mage mutters a hex. Your next strike will be weakened.");
        hit(rand(2, 3), "Sparks sting you.", 0.4);
      } else {
        hit(rand(...def.dmg), "A bolt of violet fire lances out.", 0.4);
      }
      break;
    }
    case "dragon": {
      if (!e.enraged && e.hp <= e.max / 2) {
        e.enraged = true;
        log.push("The wyrm roars, scales glowing like coals. It is enraged!");
      }
      if (e.charging) {
        e.charging = false;
        hit(rand(15, 19), "FIRE BREATH engulfs the field!", 0.85);
      } else if (e.turns % 3 === 0 || chance(e.enraged ? 0.45 : 0.3)) {
        e.charging = true;
        log.push("The wyrm rears back and draws a deep, rumbling breath…");
      } else if (chance(0.3)) {
        hit(rand(3, 5), "Its tail sweeps low.");
        if (p.hp > 0) hit(rand(3, 5), "Then the claws follow.");
      } else {
        hit(rand(...def.dmg), "The wyrm rakes you with its claws.");
      }
      break;
    }
  }

  // ---- Burning (from the imp's fireballs) ticks at the end of the turn ----
  if (p.burn > 0 && p.hp > 0) {
    p.hp = Math.max(0, p.hp - 2);
    p.burn -= 1;
    push({ target: "player", text: "-2", tone: "hit" });
    log.push(`Flames sear you: -2.${p.burn > 0 ? ` (${p.burn} more turn${p.burn === 1 ? "" : "s"})` : " The fire dies out."}`);
  }

  if (p.hp <= 0) log.push("You fall. The road claims another knight.");
  return finish(s, { ...s, player: p, enemy: e, phase: p.hp <= 0 ? "defeat" : "choose", fx, seq }, log);
}

/** Advance to the next round after a win: a short rest, then a new foe. */
export function nextRound(s: BattleState): BattleState {
  if (s.phase !== "round-won") return s;
  const round = s.round + 1;
  const enemy = spawn(round, s.enemy.kind);
  const rest = Math.min(PLAYER_MAX - s.player.hp, 8);
  const def = ENEMIES[enemy.kind];
  const intro =
    enemy.kind === "dragon"
      ? `The ground shakes. The ${def.name}, ${def.epithet}, descends. ${def.trait}`
      : `A ${def.name} steps from the shadows. ${def.trait}`;
  return {
    ...s,
    round,
    phase: "choose",
    enemy,
    player: { ...s.player, hp: s.player.hp + rest, guarding: false, riposte: false, hexed: false, burn: 0 },
    log: [...s.log, `You rest and bind your wounds: +${rest} HP.`, intro].slice(-7),
    fx: [],
  };
}

function finish(_prev: BattleState, next: BattleState, lines: string[]): BattleState {
  return { ...next, log: [...next.log, ...lines].slice(-7) };
}

// ---- ASCII sprites (knight faces right, foes face left) ----

// Knight: ASCII art by b'ger (signature on the original), facing right.
// String.raw keeps every backslash literal; the last line must not end in one.
export const KNIGHT = String.raw`
 /'
 ||
 ||      ** *
 ||      __X_
 ||     ( ___\
 ||     |:  \\
><><  ___)..:/_#__,
(X|) (|+(____)+\ _)
 o|_\/>> + + + << \
   |:\/|+ + + +| \_\<
   \./  XXXXXX.  (o_)_
       /+ + + |   \:|
      /+ +/+ +|  -/->>>----.
     /+ +|+ /XX /   _--,  _ \
    \+ + + /  |X   (,\- \/_ ,
    /\+ + /\  |X \    /,//_/
   +_+_+_( )o_)X  \  (( ///
    (_o(  /__/ X   \  \\//
     \_|  |_/  X    \ ///
     \_| >(_/        \,/
,////__o\ /__////,    V`;

export const SPRITES: Record<EnemyKind, string> = {
  goblin: String.raw`
    ,      ,
    /\(oo)/\
      (vv)
  |--/|##|\
     /  \
    ^    ^`,
  // Demonic cat imp: a classic kaomoji, with its kanji removed.
  imp: String.raw`
　/ノ＼ ハ,,ハ Ψ
／ノ＼( ゜ω゜)｜
⌒ ⌒ (∪       つ
　 　←し―Ｊ　｜`,
  // Evil sorcerer: ASCII art by hjm (signature on the original).
  mage: String.raw`
              _,-'|
           ,-'._  |
 .||,      |####\ |
\.${"`"}',/     \####| |
= ,. =      |###| |
/ || \    ,-'\#/,'${"`"}.
  ||     ,'   ${"`"},,. ${"`"}.
  ,|____,' , ,;' \| |
 (3|\    _/|/'   _| |
  ||/,-''  | >-'' _,\\
  ||'      ==\ ,-'  ,'
  ||       |  V \ ,|
  ||       |    |${"`"} |
  ||       |    |   \
  ||       |    \    \
  ||       |     |    \
  ||       |      \_,-'
  ||       |___,,--")_\
  ||         |_|   ccc/
  ||        ccc/`,
  dragon: String.raw`
       __          /\      /\
   ___/ o\__      /  \____/  \
  <___   ___\____/            \___
    vv \/    \                 ___>
             /  /\____/\  /\  \
            /__/       /__/ \__\ `,
};

export const FIRE = String.raw`~~<<~~<<~~`;
