# Genesis

A single-player 3D fantasy-medieval god sim for the browser. Shape a world, watch civilizations grow from tribes, and later step into it as a mortal in first person.

**One simulation, two lenses:** the world runs the same whether you act as a god or live as a citizen.

## Status

Built in phases; each one is playable before the next begins.

| Phase | Scope | State |
|---|---|---|
| 1 | World and camera | **Done** |
| 2 | Hotbar and basic powers | **Done** |
| 3 | People and tribes | **Done** |
| 4 | More races and civilizations | **Done** |
| 5 | Creatures, disasters, history | **Done** |
| 6 | Guided intro and sandbox polish | |
| 7 | Detail conversion and first person | |
| 8 | Citizen basics | |
| 9 | War | |
| 10 | Divine mode, expeditions, music, polish | |

### Phase 5: creatures, disasters and the chronicle (latest)

- **Monsters:** goblin bands camp in the hills and woods, ambush strays and raid the nearest town's stores, and run when outnumbered; a town robbed twice sends a party to hunt them down. Trolls roam the high ground, eat sheep and deer, and now and then come down on a town to smash its houses (walls do not stop them). Giant spiders lurk near their webs. Skeletons rise from ruins and graves and march on the living; zombies are slow, but anyone they kill rises as one of them, with the same face. Ghosts haunt a town and frighten the old to death until a chapel, churchyard or temple lays them to rest. Now and then a dragon wakes in the mountains (most often by an erupting volcano), sleeps curled in its lair, then flies out against a town to burn its roofs and feed, and goes home to heal.
- **The people fight back:** people run indoors when a monster comes near; a town calls out its fit folk against one at its edge, and the walls and keep of a great town shoot at it. Every monster has wounds; a slain troll or dragon is remembered with the name of the one who struck the last blow. The **Monsters** setting (new world and Settings) says how often they come of themselves, and the **Monsters** powers summon any of them.
- **Fish and birds:** fish school in the seas and leap now and then; flocks of birds wheel over the land near the camera.
- **Disasters:** earthquakes, volcanoes, falling stars, floods, tsunamis, plague, blight, wildfire and great storms, as powers or of themselves (the **Disasters** setting). Each does lasting harm and is recorded with what it cost.
- **The chronicle as a book** (C, or the book button): every event by year with the ages as chapters, sections for wars, realms, towns, disasters and monsters, a search, and newest or oldest first.
- No free model of a bear or a griffin turned up, so those are not in yet.

### History, kingdoms and war

- **Let years pass:** a new world can start with 25, 60, 120 or 250 years of history already played out, from a few bands of the peoples you pick; or, in a running world, the pause menu skips ahead 10 to 200 years. The years run as fast as the computer allows, with a Stop button, and the chronicle records everything that happened.
- **Daily life:** people work long stints, sit on benches by the well, fountain, tavern and market or on logs round the campfire, stand talking in small groups, and rest at home. Shepherds lead their flocks out to graze and back to the pen.
- **Realms:** a kingdom has a name in its people's tongue (the Kingdom, Realm, Hold or Horde of its capital), one banner flown by every town sworn to it, and a royal road to each. Rulers are styled by their people and sex (King or Queen, High King, Thane-King, Warlord), belong to a house, and pass the crown to their children, then their kin; a name used again takes a number. Cities send settlers out to found new towns sworn to them. A great sworn city with an ambitious lord may throw off its oath. A place emptied by war, plague or hunger dwindles to a lesser stage.
- **Becoming a kingdom:** a city with 110 people, three settlements sworn to it, 300 people in its realm, a keep, stone walls and a great temple.
- **War:** ambitious, cruel or old-enemy rulers of cities and kingdoms declare war on their neighbours, a few wars at a time across the world, and rest for some years after one. Each side calls up a share of the fighting folk near its capital (no town gives more than three in ten), musters them outside its walls, and marches in column along the roads in its banner's colours. Defenders march out to meet an army loose in their lands; armies that meet form lines and fight it out until one side breaks. Besiegers ring a town, cut off its food, and storm it when they are strong enough; walls, palisades and keeps hold out longer. A fallen town swears to its conqueror, a cruel one sacks and burns it first, and when a capital falls its realm falls with it. Wars end in conquest or a weary peace. Armies carry labels saying where they are going; the settlement panel shows the realm, its ruler's house and who it is at war with.

### Realistic look

The world is drawn to look real rather than painted:

- **Light and sky:** a physically based sky (Rayleigh and Mie scattering) that also lights every surface through an environment map, physically based materials, a filmic tone curve, distance haze, and only a light finish (faint vignette and grain, a little bloom on lava and sun glints).
- **Ground:** photo textures for grass, rock, sand, snow and dirt, blended per cell from the biome, slope, snowline, fields, trodden ground and fire scars. Rock is mapped from three sides so cliffs do not smear, the photos' normal maps add small bumps, and meadows vary between drier and lusher patches.
- **Water:** colour absorbed with depth, moving waves, the sky reflected more at grazing angles, the sun's glint and a thin surf line.
- **Clouds:** soft, lit from above and grey underneath.
- **Trees and rocks:** oaks, ashes, pines, twisted swamp trees, dead trees and bushes grown with ez-tree, with photo bark and leaves; boulders from photo scans. Further out, each tree is a card drawn from its own model, so the forest reads the same at every distance, and the cards cast tree-shaped shadows.
- **Buildings:** houses assembled from the Medieval Village kit, with normal maps and open shutters; tents, roundhouses, granaries, pens, standing stones, wells, smithies, windmills, markets, chapels, temples, keeps, palisades and stone walls made in code and dressed in photo textures (thatch, daub, bark, planks, stone, slate, cobbles, hide).

### Performance in big worlds

- People far from the camera are drawn with a simplified model and no shadow; anyone off screen is not drawn. A busy 1,200-person view went from about 6 million triangles to 1.3 million.
- Path searching uses flat typed arrays instead of maps, at most four new searches run per frame, and goals that just failed are not searched again for a few days.
- Each frame gives the simulation about 12 ms. On a busy world at a high speed the clock runs a little behind rather than freezing the screen.
- Terrain repaints after edits are spread over frames, nearest chunks first.

### Phase 4 adds

- **Four peoples:** humans, elves, dwarves and orcs, each placed with its own power. Each lives longer or shorter (elves about three times a human life, dwarves twice, orcs less), has children faster or slower, prefers its own land (elves the forests, dwarves hills and mountains, orcs the badlands and plains), is better or worse at kinds of work (dwarves quarry best, orcs and elves hunt best), and has names in its own language.
- **Their own towns:** humans lay out a square with streets and rings of lanes; elves scatter their houses through the woods with no streets, clear no trees and build no walls; dwarves build on a straight grid of streets with square ring roads; orcs pack their huts round the fire and build palisades of spiked stakes instead of stone walls.
- **Their own buildings:** elves build round white houses under curved green spires, houses in the trees, colonnaded temples and palaces of slender towers; dwarves build squat stone houses under low slate roofs, great halls under glowing runes, forges, stepped temples, and thick square towers and walls; orcs live in hide yurts and long halls on ribs of bone, gather at totem circles round war fires, and keep their warlords in stake forts. Anything without its own model uses the human one.
- **Their own looks:** elves are tall, slim and fair, dwarves short, broad and bearded, orcs tall, heavy and green, each dressed in its own colours.
- **How the peoples feel about one another:** each pair has an opinion score, starting from the old grudges (elves and orcs hate each other; dwarves and humans get along). Trade between peoples warms it; crowded borders sour it. Changes of mood go into the chronicle. People join only a settlement of their own kind or a friendly people, and a city takes vassals only of its own kind or friends.
- **Rulers with a character:** each new ruler has ambition, greed, piety and cruelty, leaning by people (orc warlords run cruel). Ambition sends out more new settlements and reaches further for vassals; greed takes more tribute; piety fills the shrines; cruelty drives the hungry away and angers the neighbours. Hover a building to see its ruler and how its people feel about the others.
- **The three ages:** the world moves from the tribal age through the early kingdom age to the medieval age as its most advanced people does, shown beside the date.

### Towns and kingdoms

- **Planned towns:** from the village on, a settlement lays out a square and main streets heading toward its neighbours and open land, bending round steep ground; lanes branch off as it grows. Houses stand on plots along the streets with their doors on the street, and builders level each plot on a slope. Civic buildings take the square and the main street, workshops the main streets, farmsteads the edge with a patchwork of fields around them, and camps for timber, stone and fish go out where those are found. Towns cobble their square and main streets; cities their lanes too.
- **Roads between places:** tracks are found over the easiest ground to the nearest neighbours.
- **Walls that make sense:** palisades and stone walls follow the edge of the built-up land, step around steep faces, leave gaps where cliffs or water already guard the town, open in gates where streets leave, and keep to the settlement's own ground, so neighbouring towns' walls never meet.
- **A sixth stage, the kingdom:** a city takes the settlements within reach as vassals, who send it tribute. With enough people, vassals, a keep, stone walls and a great temple it becomes a kingdom, and raises a castle around its keep that grows through five sizes as the realm grows.
- **More buildings:** farmsteads, barns, bakeries, taverns, woodcutters' camps, quarries, fishing huts with jetties, stables, churchyards and fountains, each with an effect.
- **People with lives:** everyone has a house; they go home to rest and are out of sight indoors, children play at their door or in the square, the old sit in the square, people drop in at the tavern, market, chapel or well, harvests go to the granary or barn, and in a town people keep to the streets. A walker blocked by water finds a way round.
- **Room to grow:** larger maps (384 to 1024 cells), daughter settlements founded 50 to 80 cells away, and much larger towns.
- **Quieter news:** the chronicle's headlines appear in a short feed at the side of the screen instead of the middle.
- **Fire and rain:** grass fires race and burn out in a day; forest fires creep and smoulder; wind, slope, season and rain decide how fire moves, and roads, water and wet ground stop it. Storms are towering, dark-based clouds that drift with the wind and trail veils of rain.

### Phase 3 adds

- **Tribes form on their own:** people placed near each other make camp around a campfire, under a name of their own. Wanderers who come near a settlement join it.
- **Work you can watch:** people gather berries and roots, fish from the shore, hunt deer and sheep, fell trees, quarry stone, work the fields, build, and carry what they get home. Children play by the fire; the old rest. Hover anyone to see their home and what they are doing.
- **Growth by simple rules:** food, timber, stone and housing decide everything. Children are born when there is food to spare and room to live. Woodcutters clear the land around home first, and felled forest grows back.
- **Five stages of a settlement** (now six; see above), each needing people, stores and certain buildings to reach:

  | Stage | Age | Needs | Builds |
  |---|---|---|---|
  | Camp | Tribal | | tents, campfire, drying racks |
  | Hamlet | Tribal | 8 people, food and timber | roundhouses, granary, animal pens, standing stones, first fields |
  | Village | Early kingdom | 18 people, granary, standing stones | cottages and longhouses, well, smithy, chief's hall, palisade, dirt roads |
  | Town | Early kingdom | 40 people, stone, hall, well, smithy | stone cottages, town houses, windmill, market, chapel, stone walls |
  | City | Medieval | 90 people, stone, market, windmill, chapel, palisade | tall houses, keep, great temple, guildhall |

  Buildings do something: the granary stores more food, pens raise animals, the well brings more births and slows fires, the smithy and guildhall speed all work, the windmill makes fields feed more, the market trades with neighbours, and stones, chapels and temples keep people together through famine. Workshops only work while someone is in them. Better homes replace the old ones, and walls replace the palisade. Hover a building to see what it does and what its settlement needs to grow.
- **Splitting and decline:** crowded settlements send a band off to found a new home; famine drives families away and starves those who stay; fire burns homes down and floods take them. An empty settlement is left as roofless ruins that crumble away over the years and the land around it goes back to the wild.
- **Leaders:** each settlement has an elder or chief; when they die, someone takes their place.
- **The chronicle** records each founding, new stage, new building, famine, new chief and abandonment, and the game tells you as they happen.
- **Seeing it all:** names and head counts float over each settlement (click one to fly there); the minimap shows each settlement's lands in its own colour; hover a building for its settlement's people, food, wood, stone and fields.
- Settlements, and what everyone is doing, are saved with the world.

### Phase 2 adds

- **Hotbar and power browser:** nine slots on keys 1–9, every power listed by group (P), any power can be put on any slot. Brush size with `[` and `]`; right-click or Esc puts a power down.
- **Shape:** raise, lower and flatten land. New land takes the climate of its height, gets a biome and grows plants over the following seasons; lowered land floods into lakes and seas.
- **Weather:** rain storms that put out fires, speed regrowth and slowly turn dry land green; lightning that kills what it hits and starts forest fires.
- **Wildfire:** a fire catches in the undergrowth, climbs into the crowns and creeps on over weeks of game time, faster downwind, uphill and through dry, thick forest. Each tree chars and burns for about a fortnight, and fire leaves black ash and standing charred trees. Flames, sparks, smoke and a glow on the land show it close up.
- **Regrowth over years:** the ash weathers to bare earth and back to green; grass returns in the first year; seedlings come up beside the dead trees and take about a dozen years to grow to full size; the dead trees fall after a few years.
- **Life:** people (each with a name), sheep, deer and wolves, as rigged, animated models: they walk, run, graze, work and rest, and when they die they fall and lie a while. People vary in build, skin, hair and clothing. They wander, flock, flee and hunt; animals breed; all grow old and die. Hover one to see who it is.
- **Smite:** a shaft of light that ends every living thing under it.
- Creatures, fires, storms and regrowth are saved with the world.

### Phase 1 includes

- **World creation:** random from a seed, seed plus sliders (land, mountains, climate), or a blank ocean. Four sizes from 384 to 1024 cells across.
- **Flat map ringed by ocean** with the six biome families: grassland and forest, mountains and hills, desert and badlands, snow/tundra/ice, swamp, and volcanoes with lava. Inland lakes are told apart from the open sea.
- **Look:** real sun shadows, eroded terrain with baked ambient occlusion, soft biome blends, water, sky and drifting clouds (now drawn realistically; see above).
- **Plants:** tree, rock, grass and flower models close to the camera (swaying in the wind, grass tinted by the ground under it), lighter cards further out.
- **Post-processing:** bloom, tone mapping and a light finish. Graphics quality (Low, Medium, High) in Settings.
- **God camera:** pan, zoom toward the cursor, rotate, tilt, minimap.
- **Chunk streaming with level of detail:** the map is split into 32-cell chunks that load, unload and change detail with distance; plants appear only up close.
- **Inspect and debug overlays:** hover any cell for biome, elevation, temperature, moisture and growth; overlays for biomes, elevation, temperature and moisture; F3 for render stats.
- **Time:** pause, normal, fast and ultra-fast, with years and seasons.
- **Saving:** multiple named slots in the browser, plus export and import as `.genesis` files (gzip-compressed). A chronicle of world events is stored from the start.

## Running it

ES modules and a web worker need a web server rather than opening the file directly:

```bash
python3 -m http.server 8080
```

Then open http://localhost:8080.

## Controls

| Input | Action |
|---|---|
| W A S D or arrows | Move (Shift for faster) |
| Mouse wheel, + − | Zoom toward the cursor |
| Right-drag | Grab and pan the land |
| Middle-drag, Q E R F | Rotate and tilt |
| H | Overview of the whole world |
| Space | Pause or resume time |
| , . | Slower or faster time |
| B L T M | Overlays: biomes, elevation, temperature, moisture |
| Click the minimap | Fly there |
| Ctrl S | Save |
| Esc | Menu |
| F3 | Debug stats |

## Project layout

The simulation never imports rendering code, so its logic could later move to a desktop engine.

```
src/sim/      World state, generation, biome rules, clock (pure JS, runs in Node)
src/render/   three.js view: terrain chunks, water, sky, plants, creatures, fire, camera, overlays
src/ui/       Menus, HUD, minimap
src/build.js  Content hashes of the loaded files (written by tools/stamp.mjs)
src/io/       Save slots (IndexedDB) and file export/import
assets/       Downloaded models, repacked (see CREDITS.md)
tools/        bake-creatures: turns rigged FBX or glTF models into assets/creatures.json
              pack-buildings: assembles village buildings from kit pieces into assets/buildings.gltf.json
              pack-structures: packs the photo textures for code-made buildings into assets/structures.json
              bake-trees: grows the trees with ez-tree in headless Chromium and exports them as a GLB
              pack-nature: packs those trees, the boulders and the ground cover into assets/nature.gltf.json
              pack-ground: packs the ground photo textures into assets/ground.json
vendor/       three.js
tests/        Simulation tests
```

The village buildings are assembled ahead of time: `tools/pack-buildings/pack.mjs` places the Medieval Village kit's 2 m wall, corner, door, window, roof and chimney pieces on its grid to make each house, joins the pieces per material, simplifies them, keeps the normal maps, shrinks the textures, and writes them into one embedded glTF file. `tools/pack-buildings/view.html` shows them side by side. The other buildings, and every elf, dwarf and orc building, are made in code (`src/render/structures.js`, `src/render/raceStructures.js`) and dressed with Poly Haven textures that `tools/pack-structures/pack.mjs` packs into `assets/structures.json`.

The trees are grown ahead of time: `tools/bake-trees/bake.cjs` opens `bake.html` in headless Chromium, grows each tree listed in `specs.json` with ez-tree (fewer, larger leaf cards than its presets, about 2,000 triangles a tree) and exports them as a GLB. `tools/pack-nature/pack.mjs` adds three Poly Haven boulders (simplified to a few hundred triangles, keeping their colour and normal maps) and the grass, ferns and flowers from the old pack, and writes `assets/nature.gltf.json`. `tools/pack-ground/pack.mjs` evens out the large blotches in the ground photos, so their tiling is hard to see, and writes them with their normal maps and mean colours into `assets/ground.json`.

The creature models are baked ahead of time: `tools/bake-creatures` loads each rigged FBX or glTF model in headless Chromium with three.js (a person is an outfit, a head cut from a base character and a hairstyle, all on one rig, with clips from a separate animation library), simplifies it with meshoptimizer, folds the finger bones into the hands, keeps the clips listed in `specs.json` (adding a walk cycle for animals that lack one), and writes each model's mesh, bone weights and every frame's bone matrices (as half floats) into `assets/creatures.json`. Zombies, trolls and ghosts wear the people's bodies, recoloured (and for trolls, drawn bigger; ghosts are drawn see-through). The game draws each model as one instanced mesh, skinned on the GPU from those matrices. `node tools/bake-creatures/lod.mjs` then adds a far version of each detailed model (about a fifth of the triangles, made by snapping vertices to a coarse grid); figures more than 70 units from the camera use it and cast no shadow, and creatures outside the view are not drawn at all.

## Updating the files

After changing any file the game loads, run `npm run stamp`. It adds a hash of each file's contents to its address (in `index.html`'s import map and in `src/build.js`), so a browser never mixes cached old files with new ones.

## Tests

```bash
npm test
```

Runs the simulation tests under Node (no dependencies to install): determinism, ocean edges, biome coverage, sliders, blank ocean, volcanoes, lakes, save round trips and the clock; shaping, fire, rain, regrowth and creatures; camps forming, working, building, becoming villages, splitting, starving, losing homes to fire and flood, and saving; the four peoples' lifespans, names, opinions, rulers and layouts; succession, rulers' titles, and a war fought, saved mid-march and won; each disaster; and monsters summoned, feared, fought, turning their victims, raiding and burning, and saved.

See [CREDITS.md](CREDITS.md) for third-party code and fonts.
