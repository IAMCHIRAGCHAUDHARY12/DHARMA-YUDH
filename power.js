// ==================================================================
//  DHARMA YUDDH - CANON POWER TABLE  (based on the Ramayana)
// ==================================================================
//  How to use: edit the numbers below, commit on GitHub, wait for Render to redeploy.
//  Both online players load this same file, so they always match.
//
//  Every character has three ratings from 1 to 10, taken from their deeds in the epic:
//     atk    = how hard they hit        (becomes the game's damage multiplier)
//     tough  = how hard they are to hurt (becomes health + defence)
//     spd    = how fast they move
//  The game turns the ratings into its own numbers automatically.
//
//  CANON_DIAL controls how much the story's power gaps matter in a fight:
//     0    = everyone equal (pure skill)
//     0.8  = story order is clear, but a weaker fighter can still win with skill  (default)
//     1.0  = full canon gaps - Ram and Hanuman will crush Akshayakumara
//     1.4  = extreme
//  NOTE: the ratings follow the commonly told episodes (mainly Valmiki's Ramayana, plus Ramcharitmanas).
//  Tellings differ, and Ahiravan comes from later regional versions, so treat this as a sensible
//  reading, not the only one. Change any rating if you read it differently.
// ==================================================================
var CANON_DIAL = 0.8;

var CANON = {
  // ---- TEAM DHARMA --------------------------------------------------------------
  // Avatar of Vishnu. Alone he destroyed 14,000 rakshasas at Janasthana and finally slew Ravana. Wields the Brahmastra.
  ram:      { atk:10,  tough:9.5, spd:7   },
  // Rudra's amsha, son of Vayu. Leapt the ocean, burned Lanka, lifted a mountain, felled Ravana's sons and generals. Near-invulnerable.
  hanuman:  { atk:9.5, tough:9.5, spd:9.5 },
  // King of birds, Vishnu's mount. His mere arrival broke Indrajit's Naga-pasha. Fastest being in the epic; fights little.
  garuda:   { atk:9,   tough:8.5, spd:10  },
  // Incarnation of Sheshanaga. Slew Indrajit and Atikaya, survived Ravana's Shakti spear. A peerless archer.
  lakshman: { atk:8,   tough:7.5, spd:7.5 },
  // Son of Vali (who once held Ravana under his arm). Struck Ravana's crowns off; strong and fearless, but young.
  angad:    { atk:7,   tough:6.5, spd:7   },
  // Vanara king, son of Surya. Strong and brave, but weaker than his brother Vali and beaten by Kumbhakarna.
  sugriva:  { atk:6.5, tough:7,   spd:7   },
  // Ravana's brother. A man of dharma and wisdom (shields and healing), not a great warrior.
  vibhishan:{ atk:4.5, tough:6,   spd:5.5 },

  // ---- TEAM RAVANA --------------------------------------------------------------
  // Ten-headed king of Lanka, boons from Brahma, conqueror of the three worlds. Only a human (Ram) could kill him.
  ravana:   { atk:8.5, tough:8.5, spd:5.5 },
  // Colossal brother of Ravana. Fought the whole vanara army alone; only Ram's Aindrastra felled him. Huge but very slow.
  kumbhakarna:{atk:8.5,tough:8,   spd:2.5 },
  // Indrajit - defeated Indra himself, fights unseen, bound Ram and Lakshman with the Naga-pasha. Fast and deadly.
  meghnad:  { atk:8,   tough:7,   spd:8.5 },
  // Ravana's son, armoured by Brahma's boon, wielder of the Brahmastra. Slain by Lakshman.
  atikaya:  { atk:7,   tough:7.5, spd:5   },
  // Sorcerer king of Patala (from later regional tellings). Tricks and illusions; slain by Hanuman.
  ahiravan: { atk:6,   tough:5.5, spd:6   },
  // Shape-shifting illusionist (the golden deer). Fast and slippery, but flung across the sea by a single arrow of Ram.
  maricha:  { atk:4.5, tough:4.5, spd:8   },
  // Ravana's youngest son. Fought bravely in Ashoka Vatika and was slain by Hanuman.
  akshayakumara:{atk:3.5,tough:3.5,spd:6.5}
};

// Optional fine tuning AFTER the formula. Example: ravana:{ dmg:1.3 }   (hp, dmg, def, spd)
// You can also change special moves: powers:[{cost:15,dmg:8},{cost:40,dmg:16},{cost:50,dmg:20},{cost:100,dmg:38}]
var OVERRIDE = {
};

// ---- conversion into game numbers (no need to edit below) ----
window.POWER = (function () {
  var out = {}, r2 = function (v) { return Math.round(v * 100) / 100; };
  for (var k in CANON) {
    var c = CANON[k];
    out[k] = {
      dmg: r2(1 + (c.atk   - 5.5) * 0.07 * CANON_DIAL),
      hp:  r2(1 + (c.tough - 5.5) * 0.06 * CANON_DIAL),
      def: r2(1 + (c.tough - 5.5) * 0.05 * CANON_DIAL),
      spd: r2(1 + (c.spd   - 5.5) * 0.06 * CANON_DIAL)
    };
  }
  for (var o in OVERRIDE) { out[o] = out[o] || {}; for (var f in OVERRIDE[o]) out[o][f] = OVERRIDE[o][f]; }
  return out;
})();

// ==================================================================
//  FIGHT SPACING  (how close fighters must stand to hit each other)
// ==================================================================
//  Numbers are pixels between the two fighters' centres. Remove the // at the start of a line to use it.
//  punch / kick  = how far each melee hit reaches      (longer = can hit from further away)
//  body          = the closest two fighters can stand  (bigger = more space between them)
//  knock         = how far a hit pushes the victim back
//  dash / tp / ai = reach of dash attacks, teleport landing gap, and the computer's "close range" distance
//  Keep punch and kick LARGER than body, or nobody can hit anybody.
//  Game defaults:  punch 135, kick 165, body 100, knock 30, dash 112, tp 112, ai 130
window.RANGE_TUNE = {
  // punch: 135,
  // kick: 165,
  // body: 100,
  // knock: 30,
};
