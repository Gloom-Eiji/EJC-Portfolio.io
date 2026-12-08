// Turn-based logic for "The Gauntlet". Pure functions: given a state and an
// action, return the next state. Randomness comes from Math.random, called
// from event handlers (never inside a React updater).
//
// Run structure: the goblin, imp and sorcerer in a shuffled order (each drops
// a relic), then the dragon.

export type EnemyKind = "goblin" | "imp" | "mage" | "dragon";
export type Action = "attack" | "defend" | "heal" | "cloak" | "bless";
export type Phase = "choose" | "round-won" | "victory" | "defeat";
export type RelicId = "armor" | "greaterHeal" | "cloak";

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
    hp: 75,
    dmg: [1, 3],
    trait: "Hurls fireballs that burn for 2 each turn, and the burn stacks if you leave it (a flask douses it). Raises wards that blunt your blade.",
  },
  mage: {
    name: "Evil Sorcerer",
    epithet: "Weaver of Hexes",
    hp: 100,
    dmg: [2, 4],
    trait: "Spells slip past a raised shield, hexes weaken you, and he can mend his own wounds, but only twice.",
  },
  dragon: {
    name: "Elder Dragon",
    epithet: "The Last Gate",
    hp: 200,
    dmg: [4, 6],
    trait: "It gathers fire before every fireball (8 damage, then 3 burn a turn). Cloak or Defend when it does. At half health it enrages, and you may Bless yourself.",
  },
};

export const RELICS: Record<RelicId, { name: string; from: EnemyKind; effect: string; icon: string }> = {
  armor: {
    name: "Fallen Hero Armor",
    from: "goblin",
    effect: "Your maximum health rises by 10.",
    icon: String.raw`
  _______
 /|  _  |\
| | [+] | |
  |_____|
  /     \ `,
  },
  greaterHeal: {
    name: "Greater Heal",
    from: "imp",
    effect: "You regenerate 1 HP at the end of every turn, and each flask restores 2 more.",
    icon: String.raw`
    .-.
 ___| |___
(___   ___)
    | |
    '-'`,
  },
  cloak: {
    name: "Magic Cloak",
    from: "mage",
    effect: "New action, Cloak: choose it on a turn when fire is coming and the burn never takes hold.",
    icon: String.raw`
    .--.
   / oo \
  / /\  \
 /_/  \__\ `,
  },
};

const RELIC_FROM: Partial<Record<EnemyKind, RelicId>> = { goblin: "armor", imp: "greaterHeal", mage: "cloak" };

export const PLAYER_BASE_MAX = 34;
export const FLASKS = 3;
export const BOSS_FLASKS = 6; // refilled at the camp before the dragon (health is not)
export const BURN_STACK_CAP = 8; // imp burn can stack up to 8 damage a turn
export const MAX_FLASKS = 5; // flasks looted from fallen foes cap here
export const ROUNDS = 4; // three skirmishes, then the dragon

export type Fx = { id: number; target: "player" | "enemy"; text: string; tone: "hit" | "heal" | "block" | "miss" | "crit" };

export type BattleState = {
  round: number;
  phase: Phase;
  order: EnemyKind[];
  reward: RelicId | null; // relic just won, shown as a pop-up
  player: {
    hp: number;
    maxHp: number;
    flasks: number;
    guarding: boolean;
    riposte: boolean;
    hexed: boolean;
    burn: number; // turns of burning left
    burnDmg: number; // damage per burn tick
    cloaked: boolean; // cloak raised this turn
    blessed: boolean; // next attack is a Smite
    blessCd: number; // turns until Bless is available again
    relics: RelicId[];
  };
  enemy: {
    kind: EnemyKind;
    hp: number;
    max: number;
    charging: boolean; // dragon gathering fire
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

function shuffled<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = rand(0, i);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function spawn(kind: EnemyKind): BattleState["enemy"] {
  const max = ENEMIES[kind].hp;
  return { kind, hp: max, max, charging: false, enraged: false, turns: 0, shielded: false, heals: 0 };
}

export function newBattle(): BattleState {
  const order: EnemyKind[] = [...shuffled<EnemyKind>(["goblin", "imp", "mage"]), "dragon"];
  const enemy = spawn(order[0]);
  return {
    round: 1,
    phase: "choose",
    order,
    reward: null,
    player: {
      hp: PLAYER_BASE_MAX,
      maxHp: PLAYER_BASE_MAX,
      flasks: FLASKS,
      guarding: false,
      riposte: false,
      hexed: false,
      burn: 0,
      burnDmg: 2,
      cloaked: false,
      blessed: false,
      blessCd: 0,
      relics: [],
    },
    enemy,
    log: [`A ${ENEMIES[enemy.kind].name} bars the road. ${ENEMIES[enemy.kind].trait}`],
    fx: [],
    seq: 0,
  };
}

export const hasRelic = (s: BattleState, r: RelicId) => s.player.relics.includes(r);

/** Bless unlocks once the dragon is at half health; it recharges a turn after each Smite. */
export function canBless(s: BattleState) {
  return (
    s.phase === "choose" &&
    s.enemy.kind === "dragon" &&
    s.enemy.hp <= s.enemy.max / 2 &&
    !s.player.blessed &&
    s.player.blessCd === 0
  );
}

export function act(s: BattleState, action: Action): BattleState {
  if (s.phase !== "choose") return s;
  const p = { ...s.player, relics: [...s.player.relics] };
  const e = { ...s.enemy };
  const def = ENEMIES[e.kind];
  const log: string[] = [];
  const fx: Fx[] = [];
  let seq = s.seq;
  const push = (f: Omit<Fx, "id">) => fx.push({ ...f, id: ++seq });

  // ---- Bless: a free action, no enemy turn follows ----
  if (action === "bless") {
    if (!canBless(s)) return s;
    p.blessed = true;
    return finish({ ...s, player: p }, ["You kneel amid the smoke and are blessed. Your next attack becomes a Smite (×1.5)."]);
  }
  if (action === "cloak" && !hasRelic(s, "cloak")) return s;

  // ---- Your move ----
  p.guarding = false;
  if (action === "attack") {
    let dmg = rand(7, 11) + (p.riposte ? 4 : 0);
    const crit = chance(0.15);
    if (crit) dmg *= 2;
    if (p.hexed) dmg = Math.ceil(dmg / 2);
    const smite = p.blessed;
    if (smite) dmg = Math.round(dmg * 1.5);
    let warded = 0;
    if (e.shielded) {
      warded = Math.round(dmg * 0.7);
      dmg -= warded;
      e.shielded = false;
    }
    e.hp = Math.max(0, e.hp - dmg);
    log.push(
      `${crit ? "A critical blow! " : ""}${p.riposte ? "Riposte! " : ""}${smite ? "SMITE! Holy light sears" : "You strike"} the ${def.name} for ${dmg}.${p.hexed ? " (hexed: halved)" : ""}${warded ? ` Its ward absorbs ${warded} and shatters.` : ""}`,
    );
    push({ target: "enemy", text: `-${dmg}`, tone: crit || smite ? "crit" : warded ? "block" : "hit" });
    p.riposte = false;
    p.hexed = false;
    if (smite) {
      p.blessed = false;
      p.blessCd = 2;
    }
  } else if (action === "defend") {
    p.guarding = true;
    p.riposte = true;
    log.push("You raise your shield and wait for an opening.");
  } else if (action === "cloak") {
    p.cloaked = true;
    log.push("You draw the magic cloak about you.");
  } else {
    if (p.flasks <= 0) {
      log.push("Your flasks are empty. You waste a breath fumbling for one.");
    } else {
      const bonus = hasRelic(s, "greaterHeal") ? 2 : 0;
      const amt = Math.min(p.maxHp - p.hp, rand(9, 13) + bonus);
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
    log.push(last ? "The Elder Dragon crashes down. The gate is open." : `The ${def.name} falls.`);
    const reward = RELIC_FROM[e.kind] ?? null;
    if (reward && !p.relics.includes(reward)) {
      p.relics.push(reward);
      if (reward === "armor") {
        p.maxHp += 10;
        p.hp += 10;
      }
      log.push(`Relic acquired: ${RELICS[reward].name}.`);
    }
    return finish({ ...s, player: p, enemy: e, reward, phase: last ? "victory" : "round-won", fx, seq }, log);
  }

  // ---- Enemy move ----
  e.turns += 1;
  const hit = (base: number, label: string, pierce = 0.7) => {
    let dmg = base + (e.enraged ? 1 : 0);
    if (p.guarding) {
      const blocked = Math.round(dmg * pierce);
      dmg -= blocked;
      push({ target: "player", text: dmg > 0 ? `-${dmg}` : "block", tone: dmg > 0 ? "hit" : "block" });
      log.push(`${label} Your shield absorbs ${blocked}${dmg > 0 ? `, you take ${dmg}` : ""}.`);
    } else {
      push({ target: "player", text: `-${dmg}`, tone: "hit" });
      log.push(`${label} You take ${dmg}.`);
    }
    p.hp = Math.max(0, p.hp - dmg);
  };
  /**
   * Fire that keeps burning. The magic cloak, raised this turn, stops it
   * catching. With `stacks`, a new fire on an existing burn adds to the tick
   * instead of replacing it, so an unmanaged burn keeps getting worse.
   */
  const ignite = (perTick: number, turns: number, stacks = false) => {
    if (p.hp <= 0) return;
    if (p.cloaked) {
      // Reward the correct read: no burn, and a riposte from the cloak's folds.
      p.riposte = true;
      log.push("The magic cloak smothers the flames. They never catch, and you are poised to strike back.");
      push({ target: "player", text: "cloaked", tone: "block" });
      return;
    }
    if (stacks && p.burn > 0) {
      p.burnDmg = Math.min(BURN_STACK_CAP, p.burnDmg + perTick);
      p.burn = turns;
      log.push(`The flames pile on! Your burn grows to ${p.burnDmg} damage a turn for ${turns} turns. A flask would douse it.`);
      return;
    }
    p.burn = turns;
    p.burnDmg = perTick;
    log.push(`You catch fire: ${perTick} damage each turn for ${turns} turns.`);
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
        hit(rand(1, 3), "The imp hurls a fireball!");
        if (p.guarding && !p.cloaked && chance(0.5)) log.push("Your shield turns the flames aside before they catch.");
        else ignite(2, 3, true);
      } else {
        hit(rand(...def.dmg), "The imp rakes you with its claws.");
      }
      break;
    }
    case "mage": {
      // Self-heal: only when badly hurt, at most twice, and never to full.
      if (e.hp <= e.max * 0.5 && e.heals < 2 && chance(0.4)) {
        const amt = Math.min(e.max - e.hp, rand(6, 10));
        e.hp += amt;
        e.heals += 1;
        push({ target: "enemy", text: `+${amt}`, tone: "heal" });
        log.push(`The sorcerer draws on dark arts and mends ${amt} HP.${e.heals === 2 ? " His reserves look spent." : ""}`);
      } else if (chance(0.3)) {
        p.hexed = true;
        log.push("The sorcerer mutters a hex. Your next strike will be weakened.");
        hit(rand(1, 2), "Sparks sting you.", 0.4);
      } else {
        hit(rand(...def.dmg), "A bolt of violet fire lances out.", 0.4);
      }
      break;
    }
    case "dragon": {
      if (!e.enraged && e.hp <= e.max / 2) {
        e.enraged = true;
        log.push("The dragon roars, scales glowing like coals. It is enraged! A shaft of light pierces the smoke: you may now Bless yourself.");
      }
      if (e.charging) {
        e.charging = false;
        hit(8, "The dragon looses a FIREBALL!");
        ignite(3, 3);
      } else if (e.turns % 4 === 0 || chance(e.enraged ? 0.2 : 0.14)) {
        e.charging = true;
        log.push("The dragon rears back as fire gathers in its throat… Cloak to stop the burn, or Defend to soften the blast.");
      } else if (chance(0.25)) {
        hit(rand(2, 3), "Its tail sweeps low.");
        if (p.hp > 0) hit(rand(2, 3), "Then the claws follow.");
      } else if (chance(0.25)) {
        hit(rand(3, 5), "A blast from its wings hurls you back.", 0.5);
      } else {
        hit(rand(...def.dmg), "The dragon rakes you with its claws.");
      }
      break;
    }
  }

  // ---- End of turn: burning, then regeneration ----
  if (p.burn > 0 && p.hp > 0) {
    p.hp = Math.max(0, p.hp - p.burnDmg);
    p.burn -= 1;
    push({ target: "player", text: `-${p.burnDmg}`, tone: "hit" });
    log.push(`Flames sear you: -${p.burnDmg}.${p.burn > 0 ? ` (${p.burn} more turn${p.burn === 1 ? "" : "s"})` : " The fire dies out."}`);
  }
  if (hasRelic(s, "greaterHeal") && p.hp > 0 && p.hp < p.maxHp) {
    p.hp += 1;
    push({ target: "player", text: "+1", tone: "heal" });
  }
  p.cloaked = false;
  p.blessCd = Math.max(0, p.blessCd - 1);

  if (p.hp <= 0) log.push("You fall. The road claims another knight.");
  return finish({ ...s, player: p, enemy: e, phase: p.hp <= 0 ? "defeat" : "choose", fx, seq }, log);
}

/**
 * Advance after a win. Health carries over between rounds (no rest heal);
 * only the flasks are refilled at the camp before the dragon.
 */
export function nextRound(s: BattleState): BattleState {
  if (s.phase !== "round-won") return s;
  const round = s.round + 1;
  const enemy = spawn(s.order[round - 1]);
  const def = ENEMIES[enemy.kind];
  const boss = enemy.kind === "dragon";
  const p = { ...s.player, guarding: false, riposte: false, hexed: false, burn: 0, cloaked: false, blessed: false, blessCd: 0 };
  let restLine: string;
  if (boss) {
    p.flasks = BOSS_FLASKS;
    restLine = `You make camp before the lair and refill your flasks (${BOSS_FLASKS}). Your wounds remain: ${p.hp}/${p.maxHp} HP.`;
  } else {
    // No rest heal, but each fallen foe yields a flask from its pack.
    const looted = p.flasks < MAX_FLASKS ? 1 : 0;
    p.flasks += looted;
    restLine = `You press on without rest (${p.hp}/${p.maxHp} HP)${looted ? " and loot a crimson flask from the fallen" : ""}.`;
  }
  const intro = boss
    ? `The ground shakes. The ${def.name}, ${def.epithet}, descends. ${def.trait}`
    : `A ${def.name} steps from the shadows. ${def.trait}`;
  return { ...s, round, phase: "choose", enemy, reward: null, player: p, log: [...s.log, restLine, intro].slice(-7), fx: [] };
}

function finish(next: BattleState, lines: string[]): BattleState {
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
                                            __----~~~~~~~~~~~------___
                                  .  .   ~~//====......          __--~ ~~
                  -.            \_|//     |||\\  ~~~~~~::::... /~
               ___-==_       _-~o~  \/    |||  \\            _/~~-
       __---~~~.==~||\=_    -_--~/_-~|-   |\\   \\        _/~
   _-~~     .=~    |  \\-_    '-~7  /-   /  ||    \      /
 .~       .~       |   \\ -_    /  /-   /   ||      \   /
/  ____  /         |     \\ ~-_/  /|- _/   .||       \ /
|~~    ~~|--~~~~--_ \     ~==-/   | \~--===~~        .\
         '         ~-|      /|    |-~\~~       __--~~
                     |-~~-_/ |    |   ~\_   _-~            /\
                          /  \     \__   \/~                \__
                      _--~ _/ | .-~~____--~-/                  ~~==.
                     ((->/~   '.|||' -_|    ~~-/ ,              . _||
                                -_     ~\      ~~---l__i__i__i--~~_/
                                _-~-__   ~)  \--______________--~~
                              //.-~~~-~_--~- |-------~~~~~~~~
                                     //.-~~~--\ `,
};

export const FIRE = String.raw`~~<<~~<<~~`;
