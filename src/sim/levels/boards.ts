/**
 * src/sim/levels/boards.ts — the eight authored board templates.
 *
 * Owner: levels agent. Every template is 15 columns × 11 rows (W × H) and is
 * read by generateBoard() in ./index.ts. The start cell (S) sits at
 * START_CELL (7, 5); its four neighbours are always forced empty.
 *
 * Legend
 *   .  empty water                 #  white bubble
 *   %  wildcard, 50 % bubble        +  dense wildcard, 75 % bubble
 *   :  sparse wildcard, 22 % bubble
 *   b  blue bubble (1 bounce)       p  purple bubble (2 bounces)
 *   o  bouncer slot: becomes blue / purple when the round needs more, else white
 *   d  dynamite                     D  super dynamite (2-cell blast)
 *   x  dynamite slot: becomes dyn / bigdyn when the round needs more, else white
 *   J  jewel slot (the round picks cfg.jewels of them; spare slots are white)
 *   E  egg slot   (the round picks cfg.eggs.length of them; spare slots are white)
 *   S  Clawd's start pocket (empty)
 *
 * Authoring rules (checked by tests/levels.test.ts):
 *   - at least MAX_EGGS (7) egg slots, 4+ cells (Manhattan) from the start, so
 *     looped laps with more eggs never spill eggs onto other slots;
 *   - enough J / o / x / b / p / d / D slots for the round's specials, so
 *     every special lands on its own glyph;
 *   - spare slots sit inside clusters (generateBoard also drops any spare slot
 *     or wildcard bubble left with no orthogonal neighbour, so the board never
 *     shows stray single bubbles that were not drawn on purpose);
 *   - no template is symmetric under all three flips: looped laps show the
 *     board in an orientation that really differs from the first lap.
 *
 * Wildcards are resolved with the round's seeded Rng under the template's
 * symmetry (`sym`), so the seeded fill keeps the board's silhouette readable
 * and deliberate instead of noisy.
 */

/** Symmetry the wildcard fill follows. Fixed glyphs are authored as drawn. */
export type BoardSym = 'none' | 'x' | 'y' | 'xy' | 'rot';

export interface BoardTemplate {
  id: string;
  /** One-line design intent (docs / debug overlay). */
  idea: string;
  sym: BoardSym;
  rows: readonly string[];
}

export const TEMPLATES: readonly BoardTemplate[] = [
  // 1 · Kelp Shallows — friendly. Two long bowling lanes (rows 3 and 7) run
  // the full width; a clear central corridor drops Clawd right between two
  // bowling balls on the upper lane, so an early double squish is one push
  // away. Kelp clumps of uneven height hang from the surface and grow from
  // the sand, so the board reads as a swaying kelp bed rather than a grid;
  // two sandbars flank the start and hold the first jewels.
  {
    id: 'twin-lanes',
    idea: 'Two full-width bowling lanes fed by a central corridor between uneven kelp clumps.',
    sym: 'x',
    rows: [
      '##:#E:#.#:E#:##',
      'E#.#..#.#..#.#E',
      '#..#.......#..#',
      '......#.#......',
      '.##:J.....J:##.',
      '.E%:#..S..#:%E.',
      '.##:%.....%:##.',
      '......#.#......',
      '.#..o.#.#.o..#.',
      '.#.J#.#.#.#J.#.',
      'E#:##:#.#:##:#E',
    ],
  },
  // 2 · Coral Commons — open galleries between coral heads of different
  // sizes: big rounded heads in the upper corners and at the bottom centre,
  // small branching heads at the top centre and lower corners, fan corals on
  // the side walls. Every head hides something in its heart (an egg, a
  // jewel); the galleries between them are long, criss-crossing lanes.
  {
    id: 'coral-heads',
    idea: 'Coral heads of mixed sizes on an open sea floor; every heart hides an egg or a jewel.',
    sym: 'x',
    rows: [
      '.......o.......',
      '.%#%..#E#..%#%.',
      '.#E#...J...#E#.',
      '.%o%.......%o%.',
      '#..%#%...%#%..#',
      'E..#J#.S.#J#..E',
      '#..%x%...%x%..#',
      '..#.........#..',
      '.#E#..%#%..#E#.',
      '..#...#J#...#..',
      '......%E%......',
    ],
  },
  // 3 · Voltage Alley — a sunken ship's decks: four full-width alleys (rows
  // 0, 3, 7, 10) between two-deep bulkheads with staggered hatchways. Voltz
  // is fast when far away, so the alleys are both highways and kill lanes.
  // A stick of dynamite lies loose in each middle alley, ready to be bowled
  // down the lane; more charges are packed into the bulkheads beside the
  // jewel vaults, to be lit with a blocked shove from the alley.
  {
    id: 'alleys',
    idea: 'Four full-width alleys between thick bulkheads; loose dynamite to bowl down the lanes.',
    sym: 'rot',
    rows: [
      '...............',
      '#E#.##EJ+#.##E#',
      '#+#.##+#+#.##+#',
      '..d............',
      '+#+#.#...#.#x#+',
      'E+J#o..S..o#J+E',
      '+#x#.#...#.#+#+',
      '............d..',
      '#+##.#+#+##.#+#',
      '#E##.#+JE##.#E#',
      '...............',
    ],
  },
  // 4 · Spitz Shelf — two stepped terraces of layered rock: the upper one
  // steps down to the left, the lower one steps up to the right, leaving a
  // Z-shaped open band through the middle (Spitz's firing range). The rock
  // is layered: solid strata with a loose seam between them, so Clawd can
  // tunnel along a seam for cover; a boulder in each open corner and two
  // stepping stones on the middle row give a little shelter from the spit
  // lines, and a stick of dynamite rests on
  // each lower step, ready to be bowled along the ledge. Two jewels in each terrace (the
  // round uses three), so the set can be joined from either side.
  {
    id: 'shelves',
    idea: 'Two stepped, layered terraces around a Z-shaped firing range; tunnel along the seams.',
    sym: 'rot',
    rows: [
      'E##+#E#+##+#+#E',
      '#:J:+:%:+J:o...',
      '#+#+o#+##...%..',
      '#E%#d......##..',
      '...............',
      '..##...S...##..',
      '...............',
      '..##......d#%E#',
      '..%...##+#o+#+#',
      '...o:J+:%:+:J:#',
      'E#+#+##+#E#+##E',
    ],
  },
  // 5 · Rebound Reef — a walled rebound court. The reef wall has four doors
  // set like a pinwheel; blue and purple bubbles are set into the wall, so a
  // kick from the moat outside sends them ricocheting across the court.
  // Three jewels float free in a triangle: joining them is a game of bank
  // shots. The outer reef columns hold the eggs and the explosives.
  {
    id: 'rebound-gallery',
    idea: 'Pinwheel-doored court; bouncers set in the wall, kicked in from the moat; three free jewels.',
    sym: 'rot',
    rows: [
      'E:............E',
      '+.#b#.#o##p#b.%',
      '%.#.........#.E',
      '+.p....J......%',
      'E.o.........#.d',
      'x.#....S....#.x',
      'd.#.........o.E',
      '%...J.....J.p.+',
      'E.#.........#.%',
      '%.b#p##o#.#b#.+',
      'E............:E',
    ],
  },
  // 6 · Whirlpool Crossing — a two-armed whirlpool. Each arm starts as a
  // stub next to the start (dynamite on its tip, ready to kick outward),
  // swells into a thick current across the top or bottom, then curls down
  // the side wall and frays out. Lots of open water for the fast starfish,
  // and long curved channels for Clawd.
  {
    id: 'whirlpool',
    idea: 'Two-armed spiral swirling out from the start; wide open channels for the fast starfish.',
    sym: 'rot',
    rows: [
      '...............',
      '..E%..%%%%%....',
      '.o....#J###E...',
      '.E...o......x..',
      '.#..J.......%#.',
      '.E..d..S..d..E.',
      '.#%.......J..#.',
      '..x......o...E.',
      '...E###J#....o.',
      '....%%%%%..%E..',
      '...............',
    ],
  },
  // 7 · The Trench — Clawd starts in the middle of a three-wide trench
  // between two thick walls. Each wall is a stack of sealed vaults: two
  // jewel vaults and a super-dynamite core, staggered so the walls mirror
  // each other by rotation (left wall jewels high and low, right wall in
  // between). The outer ledges are open swimming lanes with rock piles.
  {
    id: 'trench',
    idea: 'Central trench between thick walls of staggered jewel vaults and super-dynamite cores.',
    sym: 'rot',
    rows: [
      '#E.###...:#:.E#',
      '%..#J#...%E%..%',
      '.o.###.:.###.x.',
      '...+#+...#J#...',
      '%.x#D#...###.o%',
      'E#.+#+.S.+#+.#E',
      '%o.###...#D#x.%',
      '...#J#...+#+...',
      '.x.###.:.###.o.',
      '%..%E%...#J#..%',
      '#E.:#:...###.E#',
    ],
  },
  // 8 · Abyssal Finale — the opening puzzle. Clawd starts in a 3×3 room
  // sealed by two rings. The four jewels are the inner ring's compass doors
  // and the only cells that slide free (shoving one out leaves it in the
  // moat, to be fetched back later); every other first shove pops a bubble.
  // Two charges sit in the inner ring beside the room: a careless shove
  // lights one with Clawd right next to it (or blasts a way out on purpose).
  // Super dynamite sits in the outer ring's corners. Round the moat, reef
  // banks hold the eggs, studded with bouncers to bowl along the moat.
  {
    id: 'rings',
    idea: 'Sealed 3×3 start inside two rings; jewels are the only sliding doors; dynamite by the room.',
    sym: 'rot',
    rows: [
      'E##...#E#...##E',
      '#.............#',
      '#o..D##.###..o#',
      'E...##dJ###...E',
      ':o..##...##..o:',
      '#....J.S.J....#',
      ':o..##...##..o:',
      'E...###Jd##...E',
      '#o..###.##D..o#',
      '#.............#',
      'E##...#E#...##E',
    ],
  },
];
