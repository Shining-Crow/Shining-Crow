# How this profile dashboard works

`README.md` is **generated**, so don't edit it by hand. Edit `profile.config.json` and rebuild.

| Command | What it does |
| --- | --- |
| `npm run build` | Fetches live GitHub data and regenerates every slide and `README.md` |
| `npm run build:offline` | Same, but reuses `data/github.json` (no network) |
| `npm install && npm run video` | Downloads the 3D assets on first run (see below), then renders the hero crow portrait, `crow-realm.webp` (square loop), `crow-realm-wide.webp` (wide loop), `showreel.mp4` (1080p) and `showreel.jpg`, all supersampled. Run `npm run build` afterwards so the new crow lands in the slides |
| `npm run assets` | Just downloads the 3D assets into `.assets/` (git-ignored, ~115 MB) |
| `npm run preview` | Writes 3D preview stills to `.preview/` |
| `npm run check:impacts` | Checks every enemy round lands on the rendered crow's body (bullets ricochet, shells detonate) |
| `npm run check:strikes` | Checks every crow bolt in the rendered scene: it leaves the beak, clears the ground and river, and hits its target |

## Design: "Iridescent"

Crow feathers aren't black: they shimmer violet, blue, green and gold. The whole dashboard uses that idea: a near-black canvas, one iridescent spectrum, and **one colour per specialty**:

| Specialty | Colour | Accent key |
| --- | --- | --- |
| AI | violet `#a78bfa` | `ai` |
| Web | cyan `#22d3ee` | `web` |
| Mobile | pink `#f472b6` | `mobile` |
| Games | amber `#fbbf24` | `game` |
| Availability / status | lime `#a3e635` | `lime` |

Anything in the config that takes an `accent` uses those keys. Headlines can colour individual words with `{ai:word}`, `{web:word}` and so on.

## The slides (`assets/slides/`)

The README is ordered like a pitch: who you are, then what you build, then how you work, then proof, then contact. Every slide is a 1664×936 animated SVG that plays directly on GitHub.

| Slide | Purpose | Data |
| --- | --- | --- |
| `hero.svg` | Value proposition, availability, CTAs, live stats, 3D iridescent crow | **live** |
| `services.svg` | What I Build: outcome, deliverables and stack per specialty | config |
| `process.svg` | How I Work: delivery timeline and working principles | config |
| `ai.svg` | AI Engineering: LLM apps and RAG systems | config |
| `game.svg` | Game Development: arcade viewport, systems and pipeline | config |
| `architecture.svg` | System Architecture: request flow and service layers | config |
| `projects.svg` | Selected Work and language wall | **live** |
| `activity.svg` | Contribution heatmap, streaks and current focus | **live** |
| `cta.svg` | "Let's build something remarkable" with contact cards | config |

The hero and CTA slides link to your first contact in `cta.contacts` (your email). The workflow in `.github/workflows/dashboard.yml` rebuilds the live slides every 6 hours.

## 3D (`scripts/3d/`)

A deterministic Three.js film, rendered frame by frame in headless Chrome and encoded with ffmpeg. A crow flies down a forested river valley at golden hour. A special-forces unit on the banks fires rifles and cannons at it, and every round strikes the crow: bullets ricochet off its plumage in a spray of sparks and shells detonate against it, and it flies on completely unharmed. Twice a loop the crow strikes back: it turns to three soldiers in turn, locks on with a targeting beam, and fires one bolt at each. Every shot is solved ahead of time from the crow's exact beak position to the target's chest at the moment of impact, so all six bolts hit and knock their target flat; `npm run check:strikes` verifies this against the rendered scene. Everything, including the firing schedule, is a pure function of time, so the 8-second loops are seamless and any frame can be rendered on its own.

| Module | What it does |
| --- | --- |
| `core.js` | Loop timing, maths helpers and asset loading |
| `world.js` | Photographed HDRI sky and image-based light, sun with 4K soft shadows, meandering valley terrain splat-blended from four scanned PBR ground materials, planar-reflection river with flowing ripples and sun glint, far ridges, haze |
| `forest.js` | ~2,000 generated conifers (scanned bark, needle-card crowns with bent normals and alpha shadows), wind-swept meadow grass, scanned rocks, ferns, stumps and fallen trunks |
| `crow.js` | An anatomical crow: shoulder→elbow→wrist wing chains with 10 primaries, 11 secondaries, tertials and three covert rows, a 12-feather tail, shingled contour feathers, and a 1 Hz wingbeat that folds the wrist and opens the primaries on the upstroke |
| `squad.js` | Rigged, animated operators re-skinned in coyote/multicam, holding a scanned rifle with two-bone IK on both arms; kneeling marksmen (leg IK), sprinting scouts, and scanned cannons that traverse, elevate and recoil |
| `combat.js` | Fire schedule, ballistic projectiles aimed at points on the crow's body, black-powder smoke, ricochets and shell detonations, the crow's strikes and knock-downs |
| `scene.js` | Renderer, post (bloom, split-tone grade, vignette, grain), camera shots, showreel edit, title card |

### Third-party assets (downloaded by `scripts/fetch-assets.mjs`)

| Asset | Source | Licence |
| --- | --- | --- |
| Sky HDRI `kloppenheim_06_puresky`, ground textures, pine bark, cannon, rifle, rocks, ferns, stumps, fallen trunk | [Poly Haven](https://polyhaven.com) | CC0 (public domain) |
| Rigged soldier (`Soldier.glb`) and water normal map | [three.js examples](https://github.com/mrdoob/three.js/tree/r170/examples) (character originally from Mixamo) | MIT |

A transparent portrait of the crow is also rendered with a studio rim light and embedded into the hero and CTA slides.

To get an **inline video player** on GitHub:

1. On github.com, open `README.md` → ✏️ Edit, and drag `assets/video/showreel.mp4` into the editor.
2. Copy the `https://github.com/user-attachments/assets/...` URL that GitHub inserts, then cancel the edit.
3. Paste that URL into `video.attachmentUrl` in `profile.config.json` and push.

## Customising

- **All copy**: `profile.config.json`. That covers hero headline, availability, services, process, principles, projects and contacts. Contacts with an empty `value` are hidden. The process and principles are sensible defaults; rewrite them in your own words.
- **Palette and shared components**: `scripts/lib/ui.mjs`.
- **3D**: camera shots and the showreel edit are `SHOTS` / `REEL` in `scripts/3d/scene.js`; the unit's positions are `ROSTER` in `squad.js`; firing rhythm, weapons and the crow's strikes are `ROLE_FIRE`, `WEAPON` and `VOLLEYS` / `SHOT_GAP` in `combat.js`; the sky is chosen in `world.js` and fetched by `scripts/fetch-assets.mjs`.
