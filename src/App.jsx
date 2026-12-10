import { useEffect, useMemo, useRef, useState } from "react";
import { TREE } from "./categories.js";
import { Icon } from "./icons.jsx";
import { INFO, PANS, panOf, panLabel, panArea, levelOf, isNoMixer, isNoOven, isOneBowl, isLoafPan } from "./info.js";
import { MOODS } from "./moods.js";
import { glossify } from "./glossary.js";
import {
  DIET_FILTERS, fmtAmount, substitutionsFor, seasonName, seasonalRecipes,
  suggestRecipes, combine, dailyPick, LEFTOVERS, related, searchRecipes, allergensOf,
} from "./extras.js";

// Change this to your repo's issues page (or a mailto: link) so visitors can report wrong amounts
const FEEDBACK_URL = "https://github.com/YOUR-USERNAME/YOUR-REPO/issues/new";

const recipeFiles = import.meta.glob("./data/*.json", { eager: true });
const recipes = Object.values(recipeFiles).flatMap((m) => m.default);
const byId = Object.fromEntries(recipes.map((r) => [r.id, r]));

// recipe id -> icon name, filled in while the menu tree is built
const iconById = {};

// Turns the id lists in categories.js into real recipes. Each recipe is used once.
// Any recipe not listed anywhere is collected under "More bakes" so nothing goes missing.
function buildTree() {
  const used = new Set();
  const walk = (n, inherited) => {
    const icon = n.icon ?? inherited;
    if (n.ids) {
      const list = n.ids.map((id) => byId[id]).filter((r) => r && !used.has(r.id));
      list.forEach((r) => { used.add(r.id); iconById[r.id] = icon; });
      return list.length ? { name: n.name, emoji: n.emoji, icon, recipes: list, count: list.length } : null;
    }
    const children = n.children.map((c) => walk(c, icon)).filter(Boolean);
    return children.length
      ? { name: n.name, emoji: n.emoji, icon, children, count: children.reduce((s, c) => s + c.count, 0) }
      : null;
  };
  const top = TREE.map((n) => walk(n, undefined)).filter(Boolean);
  const extra = recipes.filter((r) => !used.has(r.id));
  if (extra.length) {
    extra.forEach((r) => { iconById[r.id] = "sparkle"; });
    top.push({ name: "More bakes", emoji: "✨", icon: "sparkle", recipes: extra, count: extra.length });
  }
  return top;
}
const tree = buildTree();

/* ---------- helpers ---------- */
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } },
};
function useStored(key, initial) {
  const [v, setV] = useState(() => store.get(key, initial));
  useEffect(() => { store.set(key, v); }, [key, v]);
  return [v, setV];
}

// The shopping list remembers how much each recipe was scaled. Older saved lists held plain ids.
const normCart = (e) => (typeof e === "string" ? { id: e, mult: 1 } : { id: e.id, mult: e.mult > 0 ? e.mult : 1 });
const UNIT_NEXT = { g: "cups", cups: "oz", oz: "g" };
const UNIT_LABEL = { g: "Grams", cups: "Cups", oz: "Oz" };

// "My bakes" log helpers
const todayStr = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const fmtDate = (s) => new Date(`${s}T00:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
const avgRating = (list) => {
  const r = list.filter((b) => b.rating > 0);
  return r.length ? r.reduce((t, b) => t + b.rating, 0) / r.length : 0;
};

const minutesOf = (r) => {
  const h = /(\d+)\s*hour/.exec(r.totalTime);
  const m = /(\d+)\s*min/.exec(r.totalTime);
  return (h ? +h[1] * 60 : 0) + (m ? +m[1] : 0);
};
// 1.5 -> "1.5", 1.3333 -> "1.33"
const fmtMult = (m) => String(Math.round(m * 100) / 100);
const fmtMins = (m) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60}` : ""}`);

// "190 °C" -> "375 °F", "26-28 °C" -> "80-85 °F" (works inside sentences too)
const fmtTemp = (t, f) =>
  !f || !t
    ? t
    : t.replace(/(\d+)(?:-(\d+))?\s*°C/g, (_, a, b) => {
        const c = (x) => Math.round((x * 9) / 5 / 5 + 32 / 5) * 5;
        return b ? `${c(+a)}-${c(+b)} °F` : `${c(+a)} °F`;
      });

const timerMinutes = (t) => {
  const m = /(\d+)(?:-\d+)?\s*(hour|min)/.exec(t || "");
  return m ? (m[2] === "hour" ? +m[1] * 60 : +m[1]) : 0;
};

// The link people copy. On the live site it points at the per-recipe share page (r/<id>/),
// which has a proper title and description for previews, then sends visitors into the app.
const shareUrl = (id) =>
  import.meta.env.PROD
    ? new URL(`r/${id}/`, location.origin + location.pathname.replace(/[^/]*$/, "")).href
    : location.href;

const FILTER_GROUPS = {
  "Quick picks": {
    "Under 1 hour": (r) => minutesOf(r) <= 60,
    Beginner: (r) => r.tags.includes("beginner"),
    "No yeast": (r) => !r.ingredients.some((i) => /yeast/i.test(i.name)),
    "Few ingredients": (r) => r.ingredients.length <= 6,
  },
  Equipment: {
    "One bowl / pot": isOneBowl,
    "No mixer": isNoMixer,
    "No oven": isNoOven,
    "Loaf pan": isLoafPan,
  },
  Dietary: DIET_FILTERS,
};
const FILTERS = Object.assign({}, ...Object.values(FILTER_GROUPS));

// Pantry items: label shown to the user + pattern matched against ingredient names
const PANTRY = [
  ["Eggs", /egg/i], ["Butter", /(?<!peanut )butter(?!milk)/i], ["Flour", /(?<!almond )flour/i],
  ["Sugar", /sugar/i], ["Milk", /\bmilk\b/i], ["Heavy cream", /heavy cream|whipping cream/i],
  ["Cream cheese", /cream cheese/i], ["Yeast", /yeast/i], ["Baking powder", /baking powder/i],
  ["Baking soda", /baking soda/i], ["Chocolate", /chocolate|chips/i], ["Cocoa", /cocoa/i],
  ["Vanilla", /vanilla/i], ["Lemons", /lemon/i], ["Apples", /apple/i], ["Bananas", /banana/i],
  ["Oats", /\boats?\b/i], ["Nuts", /almond|pistachio|walnut|pecan|peanut/i], ["Cinnamon", /cinnamon/i],
  ["Honey", /honey/i], ["Cheese", /cheddar|parmesan|gruy|swiss/i], ["Jam", /\bjam\b/i],
];
const ASSUMED = /\bsalt\b|\bwater\b/i; // never counted as missing
const cleanName = (n) => n.replace(/^[a-z ]+:\s*/i, "").replace(/\s*\(.*?\)/g, "");

function beep() {
  try {
    const c = new AudioContext();
    const o = c.createOscillator();
    o.frequency.value = 880;
    o.connect(c.destination);
    o.start();
    o.stop(c.currentTime + 0.6);
  } catch { /* ignore */ }
}

/* ---------- small components ---------- */
function Tile({ icon, emoji, name, meta, tint, onClick }) {
  return (
    <button className={`card${tint != null ? ` tint-${tint % 6}` : ""}`} onClick={onClick}>
      {icon ? <Icon name={icon} className="card-icon" /> : emoji ? <span className="card-emoji" aria-hidden="true">{emoji}</span> : null}
      <span className="card-name">{name}</span>
      {meta && <span className="card-meta">{meta}</span>}
    </button>
  );
}

function RecipeCard({ r, cardProps }) {
  const isSaved = cardProps.saved.includes(r.id);
  const icon = iconById[r.id];
  return (
    <div className="card-wrap">
      <button className="card" onClick={() => cardProps.onOpen(r)}>
        {icon ? <Icon name={icon} className="card-icon" /> : <span className="card-emoji" aria-hidden="true">{r.emoji}</span>}
        <span className="card-name">{r.name}</span>
        <span className="card-meta">{fmtMins(minutesOf(r))} · {r.yield}</span>
        {r.tags.includes("beginner") && <span className="chip">Beginner</span>}
      </button>
      <button
        className="heart"
        onClick={() => cardProps.onSave(r.id)}
        aria-pressed={isSaved}
        aria-label={isSaved ? `Remove ${r.name} from saved` : `Save ${r.name}`}
      >
        {isSaved ? "♥" : "♡"}
      </button>
    </div>
  );
}

function FilterBar({ active, onToggle, onClear }) {
  const [open, setOpen] = useState(active.length > 0);
  return (
    <div className="filterbox no-print">
      <div className="filter-head">
        <button className="pill" aria-expanded={open} onClick={() => setOpen(!open)}>
          Filters{active.length ? ` (${active.length})` : ""} {open ? "▴" : "▾"}
        </button>
        {active.length > 0 && <button className="linkish" onClick={onClear}>Clear</button>}
      </div>
      {open && Object.entries(FILTER_GROUPS).map(([group, fs]) => (
        <div key={group} className="filter-group" role="group" aria-label={group}>
          <span className="filter-label">{group}</span>
          {Object.keys(fs).map((f) => (
            <button key={f} className="pill" aria-pressed={active.includes(f)} onClick={() => onToggle(f)}>
              {f}
            </button>
          ))}
        </div>
      ))}
      {open && active.some((f) => f in DIET_FILTERS) && (
        <p className="note">
          Dietary filters only read the ingredient lists. Always check packaging labels yourself, especially for allergies.
        </p>
      )}
    </div>
  );
}

function RecipeGrid({ list, active, cardProps }) {
  const shown = list.filter((r) => active.every((f) => FILTERS[f](r)));
  if (shown.length === 0) return <p className="empty">No recipes match those filters here.</p>;
  return (
    <section className="grid">
      {shown.map((r) => <RecipeCard key={r.id} r={r} cardProps={cardProps} />)}
    </section>
  );
}

function Crumbs({ path, setPath }) {
  return (
    <nav className="crumbs" aria-label="Breadcrumb">
      <button onClick={() => setPath([])}>All</button>
      {path.map((n, i) => (
        <span key={n.name} className="crumb">
          <span aria-hidden="true">›</span>
          {i === path.length - 1 ? (
            <strong>{n.name}</strong>
          ) : (
            <button onClick={() => setPath(path.slice(0, i + 1))}>{n.name}</button>
          )}
        </span>
      ))}
    </nav>
  );
}

/* ---------- landing page extras ---------- */
function Today({ cardProps }) {
  const r = useMemo(() => dailyPick(recipes), []);
  return (
    <button className="today" onClick={() => cardProps.onOpen(r)}>
      <Icon name={iconById[r.id] ?? "sparkle"} className="today-icon" />
      <span className="today-text">
        <span className="today-label">Today's bake</span>
        <span className="today-name">{r.name}</span>
        <span className="card-meta">{r.totalTime} · {r.yield}</span>
      </span>
    </button>
  );
}

function UseItUp({ onPick }) {
  return (
    <section className="useit">
      <h2 className="season-title">Got leftovers?</h2>
      <div className="filters">
        {LEFTOVERS.map(([label, re]) => {
          const n = recipes.filter((r) => r.ingredients.some((i) => re.test(i.name))).length;
          return n > 0 ? (
            <button key={label} className="pill" onClick={() => onPick({ kind: "leftover", label })}>
              {label} <span className="count">{n}</span>
            </button>
          ) : null;
        })}
      </div>
    </section>
  );
}

function SeasonRow({ cardProps }) {
  const list = useMemo(() => seasonalRecipes(recipes), []);
  if (list.length === 0) return null;
  return (
    <section className="season">
      <h2 className="season-title">In season: {seasonName()}</h2>
      <RecipeGrid list={list} active={[]} cardProps={cardProps} />
    </section>
  );
}

function Moods({ onPick }) {
  const counts = useMemo(() => MOODS.map((m) => recipes.filter(m.test).length), []);
  return (
    <section className="moods">
      <h2 className="season-title">What's the vibe?</h2>
      <div className="grid mood-grid">
        {MOODS.map((m, i) =>
          counts[i] > 0 ? (
            <Tile
              key={m.label}
              icon={m.icon}
              name={m.label}
              tint={i + 2}
              meta={`${counts[i]} ${counts[i] === 1 ? "recipe" : "recipes"}`}
              onClick={() => onPick({ kind: "mood", label: m.label })}
            />
          ) : null
        )}
      </div>
    </section>
  );
}

// A "collection" is a mood tile or a leftover chip: a named list of recipes outside the category tree
function collectionList(c) {
  if (c.kind === "mood") {
    const m = MOODS.find((x) => x.label === c.label);
    return m ? recipes.filter(m.test) : [];
  }
  const re = LEFTOVERS.find(([l]) => l === c.label)?.[1];
  return re ? recipes.filter((r) => r.ingredients.some((i) => re.test(i.name))) : [];
}

function Collection({ coll, filterProps, cardProps, onBack }) {
  const list = collectionList(coll);
  return (
    <>
      <nav className="crumbs" aria-label="Breadcrumb">
        <button onClick={onBack}>All</button>
        <span aria-hidden="true">›</span>
        <strong>{coll.kind === "mood" ? coll.label : `Using up: ${coll.label}`}</strong>
      </nav>
      <FilterBar {...filterProps} />
      <RecipeGrid list={list} active={filterProps.active} cardProps={cardProps} />
    </>
  );
}

function BrowseTree({ path, setPath, filterProps, cardProps, onCollection }) {
  const node = path[path.length - 1];
  return (
    <>
      {node && <Crumbs path={path} setPath={setPath} />}
      {node?.recipes ? (
        <>
          <FilterBar {...filterProps} />
          <RecipeGrid list={node.recipes} active={filterProps.active} cardProps={cardProps} />
        </>
      ) : (
        <section className={node ? "grid" : "grid big"}>
          {(node ? node.children : tree).map((n, i) => (
            <Tile
              key={n.name}
              icon={n.icon}
              emoji={n.emoji}
              name={n.name}
              tint={i + (node ? path.length : 0)}
              meta={`${n.count} ${n.count === 1 ? "recipe" : "recipes"}`}
              onClick={() => setPath([...path, n])}
            />
          ))}
        </section>
      )}
      {!node && <Today cardProps={cardProps} />}
      {!node && <Moods onPick={onCollection} />}
      {!node && <UseItUp onPick={onCollection} />}
      {!node && <SeasonRow cardProps={cardProps} />}
    </>
  );
}

/* ---------- pantry mode ---------- */
function Pantry({ have, setHave, cardProps }) {
  const toggle = (l) => setHave(have.includes(l) ? have.filter((x) => x !== l) : [...have, l]);
  const ranked = useMemo(() => {
    if (have.length === 0) return [];
    return recipes
      .map((r) => {
        const needed = r.ingredients.filter((i) => !ASSUMED.test(i.name));
        const missing = needed.filter(
          (i) => !PANTRY.some(([label, re]) => have.includes(label) && re.test(i.name))
        );
        return { r, missing, hits: needed.length - missing.length };
      })
      .filter((x) => x.hits > 0)
      .sort((a, b) => a.missing.length - b.missing.length || b.hits - a.hits)
      .slice(0, 18);
  }, [have]);

  return (
    <>
      <h2>What's in your kitchen?</h2>
      <div className="filters" role="group" aria-label="Pantry items">
        {PANTRY.map(([label]) => (
          <button key={label} className="pill" aria-pressed={have.includes(label)} onClick={() => toggle(label)}>
            {label}
          </button>
        ))}
      </div>
      {have.length === 0 ? (
        <p className="empty">Tap what you have and I'll show what you can bake.</p>
      ) : ranked.length === 0 ? (
        <p className="empty">No matches yet. Try adding more items.</p>
      ) : (
        <section className="grid">
          {ranked.map(({ r, missing }) => (
            <div key={r.id}>
              <RecipeCard r={r} cardProps={cardProps} />
              <p className="missing">
                {missing.length === 0
                  ? "You have everything! ✓"
                  : `Missing: ${missing.slice(0, 3).map((i) => cleanName(i.name)).join(", ")}${missing.length > 3 ? ` +${missing.length - 3} more` : ""}`}
              </p>
            </div>
          ))}
        </section>
      )}
    </>
  );
}

/* ---------- step text with tappable glossary words ---------- */
function Gloss({ parts, className }) {
  const [open, setOpen] = useState(null);
  const shown = parts.find((p) => p.term?.key === open)?.term;
  return (
    <>
      <p className={className}>
        {parts.map((p, i) =>
          p.term ? (
            <button
              key={i}
              type="button"
              className="term"
              aria-expanded={open === p.term.key}
              onClick={() => setOpen(open === p.term.key ? null : p.term.key)}
            >
              {p.text}
            </button>
          ) : (
            <span key={i}>{p.text}</span>
          )
        )}
      </p>
      {shown && (
        <p className="gloss-def" role="note">
          <strong>{shown.title}:</strong> {shown.def}
        </p>
      )}
    </>
  );
}

/* ---------- cook mode ---------- */
function Timer({ minutes }) {
  const [left, setLeft] = useState(minutes * 60);
  const [on, setOn] = useState(false);
  const end = useRef(0);

  useEffect(() => {
    if (!on) return undefined;
    const id = setInterval(() => setLeft(Math.max(0, Math.ceil((end.current - Date.now()) / 1000))), 500);
    return () => clearInterval(id);
  }, [on]);

  useEffect(() => {
    if (on && left === 0) {
      setOn(false);
      navigator.vibrate?.([300, 150, 300]);
      beep();
    }
  }, [on, left]);

  if (!minutes) return null;
  const start = () => { end.current = Date.now() + left * 1000; setOn(true); };
  const add = (m) => { setLeft(left + m * 60); end.current += m * 60000; };
  const mm = Math.floor(left / 60);
  const ss = String(left % 60).padStart(2, "0");

  return (
    <div className="timer" role="timer" aria-live="off">
      <span className="timer-time">{mm}:{ss}</span>
      <div className="timer-btns">
        {on ? <button className="pill" onClick={() => setOn(false)}>Pause</button>
            : <button className="pill" onClick={start} disabled={left === 0}>Start</button>}
        <button className="pill" onClick={() => add(1)}>+1 min</button>
        <button className="pill" onClick={() => add(5)}>+5 min</button>
        <button className="pill" onClick={() => { setOn(false); setLeft(minutes * 60); }}>Reset</button>
      </div>
    </div>
  );
}

function CookMode({ recipe, fahrenheit, units, mult, onExit }) {
  const [i, setI] = useState(0);
  const [showIngs, setShowIngs] = useState(false);
  const step = recipe.steps[i];
  const last = i === recipe.steps.length - 1;
  const parts = useMemo(() => glossify(fmtTemp(step.text, fahrenheit), new Set()), [step, fahrenheit]);

  useEffect(() => {
    let lock;
    navigator.wakeLock?.request("screen").then((l) => { lock = l; }).catch(() => {});
    return () => { lock?.release?.(); };
  }, []);

  return (
    <div className="cook" role="dialog" aria-modal="true" aria-label={`Cook mode: ${recipe.name}`}>
      <button className="back" onClick={onExit}>✕ Exit</button>
      <p className="card-meta">{recipe.name} · Step {i + 1} of {recipe.steps.length}</p>
      <button className="pill cook-ings-btn" aria-expanded={showIngs} onClick={() => setShowIngs(!showIngs)}>
        {showIngs ? "Hide ingredients" : "Show ingredients"}
      </button>
      {showIngs && (
        <div className="cook-ings">
          {mult !== 1 && <p className="card-meta">Scaled ×{fmtMult(mult)}</p>}
          <ul>
            {recipe.ingredients.map((ing, n) => (
              <li key={n}><strong>{fmtAmount(ing.grams * mult, ing.name, units)}</strong> {ing.name}</li>
            ))}
          </ul>
        </div>
      )}
      <h2>{step.title}</h2>
      <Gloss key={`g${i}`} parts={parts} className="cook-text" />
      {(step.time || step.temp) && (
        <p className="chips">
          {step.time && <span className="chip">⏱ {step.time}</span>}
          {step.temp && <span className="chip">🌡 {fmtTemp(step.temp, fahrenheit)}</span>}
        </p>
      )}
      <Timer key={`t${i}`} minutes={timerMinutes(step.time)} />
      <div className="cook-nav">
        <button className="back" onClick={() => setI(i - 1)} disabled={i === 0}>← Previous</button>
        <button className="surprise" onClick={() => (last ? onExit() : setI(i + 1))}>
          {last ? "Done 🎉" : "Next →"}
        </button>
      </div>
    </div>
  );
}

/* ---------- type-your-own amount: change one ingredient and the rest follow ---------- */
function AmountInput({ grams, mult, name, onScale }) {
  const [text, setText] = useState(null); // what the person is typing; null = show the computed amount
  const shown = text ?? String(Math.round(grams * mult * 10) / 10);
  return (
    <span className="amt">
      <input
        type="number"
        inputMode="decimal"
        min="0"
        step="any"
        className="amt-input"
        value={shown}
        aria-label={`Grams of ${name}`}
        onChange={(e) => {
          setText(e.target.value);
          const n = parseFloat(e.target.value);
          if (n > 0) onScale(n / grams);
        }}
        onBlur={() => setText(null)}
      />
      <span className="unit">g</span>
    </span>
  );
}

/* ---------- recipe page ---------- */
function RecipeHeader({ recipe, mult }) {
  return (
    <header className="rhead">
      <Icon name={iconById[recipe.id] ?? "sparkle"} className="rhead-icon" />
      <div>
        <h2>{recipe.name}</h2>
        <div className="stats">
          <div><span>Time</span><strong>{recipe.totalTime}</strong></div>
          <div><span>Makes</span><strong>{recipe.yield}{mult !== 1 ? ` (×${fmtMult(mult)})` : ""}</strong></div>
          <div><span>Level</span><strong>{levelOf(recipe)}</strong></div>
        </div>
      </div>
    </header>
  );
}

function PanHelper({ pan, choice, mult, onChoose }) {
  return (
    <div className="pan no-print">
      <label>
        Using a different pan?{" "}
        <select value={choice} onChange={(e) => onChoose(e.target.value)}>
          <option value="">As written: {panLabel(pan)}</option>
          {PANS.map((p) => <option key={p.label} value={p.label}>{p.label}</option>)}
        </select>
      </label>
      {choice && (
        <p className="note">
          Amounts scaled ×{fmtMult(mult)} for a {choice} pan. For eggs, whisk and weigh out the amount. Batter depth changes,
          so start checking for doneness a few minutes early in a wider pan, or later in a deeper one.
        </p>
      )}
    </div>
  );
}

/* ---------- allergens ---------- */
function Allergens({ recipe }) {
  const { has, check } = useMemo(() => allergensOf(recipe), [recipe]);
  return (
    <section className="allergens" aria-label="Allergen information">
      <p>
        <strong>Contains:</strong>{" "}
        {has.length > 0
          ? has.map((a) => <span key={a} className="allergen">{a}</span>)
          : "none of the common allergens, going by the ingredient names"}
      </p>
      {check.length > 0 && (
        <p className="note">Check the label on: {check.join(", ")}. Brands differ, and soy, milk or nuts may be added or share a factory.</p>
      )}
      <p className="note">Based on ingredient names only. Always read the packaging if you're baking for someone with an allergy.</p>
    </section>
  );
}

/* ---------- my bakes ---------- */
const Rating = ({ n }) => (
  <span className="rating-static" aria-label={n ? `${n} out of 5` : "not rated"}>
    {n ? "★".repeat(n) + "☆".repeat(5 - n) : "not rated"}
  </span>
);

function BakeLog({ recipe, bakes, onAdd, onRemove }) {
  const [date, setDate] = useState(todayStr);
  const [rating, setRating] = useState(0);
  const [text, setText] = useState("");
  const mine = bakes.filter((b) => b.id === recipe.id).sort((a, b) => b.date.localeCompare(a.date));
  const avg = avgRating(mine);
  const add = () => {
    if (!date) return;
    onAdd({ key: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, id: recipe.id, date, rating, note: text.trim() });
    setRating(0);
    setText("");
    setDate(todayStr());
  };
  return (
    <section className="bakes no-print">
      <h3>My bakes</h3>
      {mine.length > 0 && (
        <p className="note">
          Baked {mine.length} {mine.length === 1 ? "time" : "times"}{avg ? ` · average ${fmtMult(avg)} out of 5` : ""}
        </p>
      )}
      <div className="bake-form">
        <label className="bake-date-field">
          Date <input type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-label="Date you baked it" />
        </label>
        <div className="rate" role="radiogroup" aria-label="Your rating">
          {[1, 2, 3, 4, 5].map((n) => (
            <button
              key={n}
              type="button"
              role="radio"
              aria-checked={rating === n}
              aria-label={`${n} ${n === 1 ? "star" : "stars"}`}
              className={`rate-btn${n <= rating ? " on" : ""}`}
              onClick={() => setRating(rating === n ? 0 : n)}
            >
              {n <= rating ? "★" : "☆"}
            </button>
          ))}
        </div>
        <input
          type="text"
          className="bake-note"
          value={text}
          maxLength={300}
          onChange={(e) => setText(e.target.value)}
          placeholder="How did it turn out? What would you change?"
          aria-label="Notes about this bake"
        />
        <button className="surprise" onClick={add}>I baked this</button>
      </div>
      {mine.length > 0 && (
        <ul className="bake-list">
          {mine.map((b) => (
            <li key={b.key}>
              <span className="bake-date">{fmtDate(b.date)}</span> <Rating n={b.rating} />
              {b.note && <span className="bake-text"> {b.note}</span>}{" "}
              <button className="linkish" onClick={() => onRemove(b.key)} aria-label={`Remove the bake from ${fmtDate(b.date)}`}>Remove</button>
            </li>
          ))}
        </ul>
      )}
      <p className="note">Saved in this browser only.</p>
    </section>
  );
}

function BakesPage({ bakes, cardProps, onRemove }) {
  const list = bakes
    .filter((b) => byId[b.id])
    .sort((a, b) => b.date.localeCompare(a.date) || b.key.localeCompare(a.key));
  if (list.length === 0) {
    return <p className="empty">Nothing in your bakes yet. Open a recipe and tap "I baked this" after you cook it.</p>;
  }
  const ids = [...new Set(list.map((b) => b.id))];
  const favs = ids
    .map((id) => ({ r: byId[id], a: avgRating(list.filter((b) => b.id === id)) }))
    .filter((x) => x.a >= 4)
    .sort((x, y) => y.a - x.a)
    .map((x) => x.r);
  return (
    <article className="recipe">
      <h2>My bakes</h2>
      <p className="note">
        {list.length} {list.length === 1 ? "bake" : "bakes"} · {ids.length} of {recipes.length} recipes tried. Saved in this browser only.
      </p>
      {favs.length > 0 && (
        <>
          <h3>Would bake again</h3>
          <RecipeGrid list={favs} active={[]} cardProps={cardProps} />
        </>
      )}
      <h3>History</h3>
      <ul className="bake-list">
        {list.map((b) => (
          <li key={b.key}>
            <span className="bake-date">{fmtDate(b.date)}</span>{" "}
            <button className="linkish" onClick={() => cardProps.onOpen(byId[b.id])}>{byId[b.id].name}</button>{" "}
            <Rating n={b.rating} />
            {b.note && <span className="bake-text"> {b.note}</span>}{" "}
            <button className="linkish" onClick={() => onRemove(b.key)} aria-label={`Remove the bake of ${byId[b.id].name} from ${fmtDate(b.date)}`}>Remove</button>
          </li>
        ))}
      </ul>
    </article>
  );
}

function RecipePage({ recipe, fahrenheit, units, saved, onSave, listMult, onToggleList, onUpdateList, note, onNote, bakes, onAddBake, onRemoveBake, cardProps, onBack }) {
  const [mult, setMult] = useState(1);
  const [panChoice, setPanChoice] = useState("");
  const [done, setDone] = useState([]);
  const [cooking, setCooking] = useState(false);
  const [copied, setCopied] = useState(false);
  const [pdfHint, setPdfHint] = useState(false);
  const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";
  const subs = substitutionsFor(recipe);
  const pan = panOf(recipe);
  const info = INFO[recipe.id];
  const more = useMemo(() => related(recipe, recipes), [recipe]);
  const stepParts = useMemo(() => {
    const seen = new Set();
    return recipe.steps.map((s) => glossify(fmtTemp(s.text, fahrenheit), seen));
  }, [recipe, fahrenheit]);

  const tick = (n) => setDone(done.includes(n) ? done.filter((x) => x !== n) : [...done, n]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl(recipe.id));
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch { /* ignore */ }
  };
  // The browser's print window can save a PDF. The page title becomes the file name.
  const savePdf = () => {
    setPdfHint(true);
    setTimeout(() => setPdfHint(false), 15000);
    setTimeout(() => window.print(), 60);
  };
  const share = async () => {
    try {
      await navigator.share({ title: `${recipe.name} · Bake Inspo`, text: `${recipe.name}: makes ${recipe.yield}, ${recipe.totalTime}`, url: shareUrl(recipe.id) });
    } catch { /* cancelled */ }
  };
  const scaleTo = (m) => { setMult(m); setPanChoice(""); };
  const hasEggs = recipe.ingredients.some((i) => /\begg/i.test(i.name) && !/egg wash/i.test(i.name));
  const hasTiny = recipe.ingredients.some((i) => i.grams * mult < 1);
  const choosePan = (label) => {
    setPanChoice(label);
    const p = PANS.find((x) => x.label === label);
    setMult(p && pan ? Math.round((p.area / panArea(pan)) * 100) / 100 : 1);
  };

  return (
    <article className="recipe">
      <div className="actions no-print">
        <button className="back" onClick={onBack}>← Back</button>
        <button className="pill" aria-pressed={saved} onClick={() => onSave(recipe.id)}>{saved ? "♥ Saved" : "♡ Save"}</button>
        <button className="pill" onClick={copy}>{copied ? "Link copied!" : "Copy link"}</button>
        <button className="pill" onClick={() => window.print()}>Print</button>
        <button className="pill" onClick={savePdf}>Save as PDF</button>
        {canShare && <button className="pill" onClick={share}>Share</button>}
        <button className="pill" aria-pressed={listMult != null} onClick={() => onToggleList(recipe.id, mult)}>
          {listMult != null
            ? `✓ On shopping list${listMult !== 1 ? ` (×${fmtMult(listMult)})` : ""}`
            : `+ Shopping list${mult !== 1 ? ` (×${fmtMult(mult)})` : ""}`}
        </button>
        {listMult != null && Math.abs(listMult - mult) > 0.001 && (
          <button className="pill" onClick={() => onUpdateList(recipe.id, mult)}>Update list to ×{fmtMult(mult)}</button>
        )}
        <button className="surprise" onClick={() => setCooking(true)}>Start cooking</button>
      </div>

      {pdfHint && (
        <p className="note no-print" role="status">
          In the print window, set the destination to "Save as PDF" (on iPhone or iPad: tap the share icon, then "Save to Files"). The PDF is named after the recipe.
        </p>
      )}

      <RecipeHeader recipe={recipe} mult={mult} />
      <Allergens recipe={recipe} />

      <section className="ingredients">
        <h3>What you need</h3>
        <div className="servings no-print" role="group" aria-label="Scale recipe">
          {[0.5, 1, 2, 3].map((m) => (
            <button key={m} className="pill" aria-pressed={mult === m} onClick={() => scaleTo(m)}>×{m}</button>
          ))}
          {mult !== 1 && <button className="linkish" onClick={() => scaleTo(1)}>Reset to original</button>}
        </div>
        <p className="note no-print">
          {units !== "g"
            ? "Switch to Grams (top right) to type your own amounts."
            : "Type an amount in the Your amount column (like 300 g flour) and everything else scales to match."}
          {units === "oz" ? " Ounces are weights, so use a kitchen scale, even for milk and water." : ""}
        </p>
        {pan && <PanHelper pan={pan} choice={panChoice} mult={mult} onChoose={choosePan} />}
        <div className={`ing-head${mult !== 1 ? " scaled" : ""}`} aria-hidden="true">
          <span>Original recipe</span>
          <span>Your amount</span>
        </div>
        <ul className={`checklist ing-list${mult !== 1 ? " scaled" : ""}`}>
          {recipe.ingredients.map((ing, n) => (
            <li key={n} className={`ing-row${done.includes(n) ? " done" : ""}`}>
              <label className="ing-orig">
                <input type="checkbox" checked={done.includes(n)} onChange={() => tick(n)} />
                <span>
                  <strong>{fmtAmount(ing.grams, ing.name, units)}</strong> {ing.name}
                </span>
              </label>
              <div className="ing-your">
                {units !== "g" ? (
                  <strong>{fmtAmount(ing.grams * mult, ing.name, units)}</strong>
                ) : (
                  <AmountInput grams={ing.grams} mult={mult} name={ing.name} onScale={setMult} />
                )}
              </div>
            </li>
          ))}
        </ul>
        {mult !== 1 && (
          <p className="note">
            Scaled ×{fmtMult(mult)} from the original.
            {hasEggs && " For eggs, whisk them and weigh out the amount."}
            {hasTiny && " Amounts under 1 g are hard to measure, so a pinch is fine for salt and spices."}
          </p>
        )}
      </section>

      {subs.length > 0 && (
        <section className="subs">
          <h3>Out of something?</h3>
          <ul>{subs.map((s, i) => <li key={i}>{s}</li>)}</ul>
        </section>
      )}

      <section>
        <h3>Steps</h3>
        <ol className="steps">
          {recipe.steps.map((s, idx) => (
            <li key={idx} className="step">
              <div className="step-text">
                <h4>{s.title}</h4>
                <Gloss parts={stepParts[idx]} />
                {(s.time || s.temp) && (
                  <p className="chips">
                    {s.time && <span className="chip">⏱ {s.time}</span>}
                    {s.temp && <span className="chip">🌡 {fmtTemp(s.temp, fahrenheit)}</span>}
                  </p>
                )}
              </div>
            </li>
          ))}
        </ol>
      </section>

      {info?.store && (
        <section className="store">
          <h3>Storing &amp; make-ahead</h3>
          <p>{info.store}</p>
        </section>
      )}

      <BakeLog recipe={recipe} bakes={bakes} onAdd={onAddBake} onRemove={onRemoveBake} />

      <section className="notes no-print">
        <h3>My notes</h3>
        <textarea
          value={note}
          onChange={(e) => onNote(recipe.id, e.target.value)}
          placeholder="Used 20 g less sugar, baked 3 minutes longer…"
          rows={3}
          aria-label={`Notes for ${recipe.name}`}
        />
        <p className="note">Saved in this browser only.</p>
      </section>

      {more.length > 0 && (
        <section className="related no-print">
          <h3>You might also like</h3>
          <RecipeGrid list={more} active={[]} cardProps={cardProps} />
        </section>
      )}

      <p className="print-only print-foot">
        Bake Inspo · {recipe.name}{mult !== 1 ? ` · scaled ×${fmtMult(mult)}` : ""}
      </p>

      {cooking && <CookMode recipe={recipe} fahrenheit={fahrenheit} units={units} mult={mult} onExit={() => setCooking(false)} />}
    </article>
  );
}

function About() {
  return (
    <article className="recipe">
      <h2>About Bake Inspo</h2>
      <p>Bake Inspo is a small, hand-built recipe collection for when you're out of ideas. Search by ingredient, browse by category, or tick what's in your kitchen.</p>
      <h3>How the recipes are written</h3>
      <p>Amounts are in grams because weighing is more accurate than cups. Recipes are written from standard baking ratios, and ovens and ingredients vary, so treat times and temperatures as a starting point and trust your eyes over the clock.</p>
      <h3>Found a mistake?</h3>
      <p><a href={FEEDBACK_URL} target="_blank" rel="noreferrer">Tell me what looks wrong</a> and I'll fix it.</p>
    </article>
  );
}

function Moved({ id, cardProps, onHome }) {
  const similar = suggestRecipes(id.replace(/-/g, " "), recipes);
  return (
    <article className="recipe">
      <h2>That recipe has moved</h2>
      <p>We couldn't find a recipe called "{id.replace(/-/g, " ")}". It may have been renamed or removed.</p>
      <button className="surprise" onClick={onHome}>Browse all recipes</button>
      {similar.length > 0 && (
        <>
          <h3>Maybe you meant</h3>
          <RecipeGrid list={similar} active={[]} cardProps={cardProps} />
        </>
      )}
    </article>
  );
}

function NoMatch({ query, cardProps, onPick }) {
  const similar = suggestRecipes(query, recipes);
  const links = tree.flatMap((t) => (t.children ?? []).map((n) => [t, n]));
  return (
    <>
      <p className="empty">Nothing matches "{query}" yet.{similar.length > 0 ? " Did you mean one of these?" : ""}</p>
      {similar.length > 0 && <RecipeGrid list={similar} active={[]} cardProps={cardProps} />}
      <p className="empty">Or browse a category:</p>
      <div className="filters" style={{ justifyContent: "center" }}>
        {links.map((p) => (
          <button key={p[1].name} className="pill" onClick={() => onPick(p)}>
            {p[1].icon && <Icon name={p[1].icon} className="mini" />}{p[1].name}
          </button>
        ))}
      </div>
    </>
  );
}

function ShoppingList({ cart, units, onRemove, onClear }) {
  const [copied, setCopied] = useState(false);
  const picked = cart.map((e) => ({ r: byId[e.id], mult: e.mult })).filter((x) => x.r);
  const items = combine(picked.map(({ r, mult }) => ({ ingredients: r.ingredients, mult })));
  const anyScaled = picked.some((x) => x.mult !== 1);
  if (picked.length === 0) {
    return <p className="empty">Your list is empty. Open a recipe and tap "+ Shopping list".</p>;
  }
  const copy = async () => {
    const text = items.map((i) => `${fmtAmount(i.grams, i.name, units)} ${i.name}`).join("\n");
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch { /* ignore */ }
  };
  return (
    <article className="recipe">
      <h2>Shopping list</h2>
      <div className="filters no-print">
        {picked.map(({ r, mult }) => (
          <button key={r.id} className="pill" onClick={() => onRemove(r.id)} aria-label={`Remove ${r.name}`}>
            {r.name}{mult !== 1 ? ` ×${fmtMult(mult)}` : ""} ✕
          </button>
        ))}
      </div>
      {anyScaled && (
        <p className="note">Amounts include the scale you chose on each recipe. For eggs, buy the next whole egg.</p>
      )}
      <ul className="checklist">
        {items.map((i) => (
          <li key={i.name}>
            <label>
              <input type="checkbox" />
              <span><strong>{fmtAmount(i.grams, i.name, units)}</strong> {i.name}</span>
            </label>
          </li>
        ))}
      </ul>
      <div className="actions no-print">
        <button className="pill" onClick={copy}>{copied ? "Copied!" : "Copy list"}</button>
        <button className="pill" onClick={onClear}>Clear all</button>
      </div>
    </article>
  );
}

/* ---------- background art ---------- */
const Star = ({ className }) => (
  <svg className={`star ${className}`} viewBox="0 0 24 24" aria-hidden="true">
    <path d="M12 0C13 7 17 11 24 12 17 13 13 17 12 24 11 17 7 13 0 12 7 11 11 7 12 0Z" />
  </svg>
);

const CakeSlice = ({ className }) => (
  <svg className={`art ${className}`} viewBox="0 0 180 130" aria-hidden="true">
    <path d="M10 70Q20 20 95 14 165 10 172 60V110Q172 118 164 118H18Q10 118 10 110Z" fill="#f6c98d" />
    <path d="M10 70Q20 20 95 14 165 10 172 60 100 52 10 70Z" fill="#f0a24a" />
    <rect x="22" y="72" width="140" height="16" rx="8" fill="#4a2a1c" />
    <rect x="22" y="96" width="140" height="14" rx="7" fill="#4a2a1c" />
    <g fill="#4a2a1c">
      <circle cx="60" cy="34" r="5" /><circle cx="90" cy="28" r="5" />
      <circle cx="120" cy="32" r="5" /><circle cx="145" cy="44" r="5" />
    </g>
  </svg>
);

function Decor() {
  return (
    <div className="decor no-print" aria-hidden="true">
      <Star className="s1" /><Star className="s2" /><Star className="s3" />
      <Star className="s4" /><Star className="s5" />
      <span className="dot t1" /><span className="dot t2" /><span className="dot t3" />
      <svg className="art spatula" viewBox="0 0 320 110">
        <rect x="110" y="44" width="200" height="22" rx="11" fill="#c98a4b" />
        <rect x="8" y="10" width="150" height="90" rx="30" fill="#f1ddb0" />
        <rect x="26" y="28" width="98" height="54" rx="22" fill="#f8ebcb" />
      </svg>
      <svg className="art spoon" viewBox="0 0 440 120">
        <rect x="8" y="52" width="270" height="18" rx="9" fill="#c98a4b" />
        <ellipse cx="350" cy="61" rx="82" ry="52" fill="#d4924f" />
        <ellipse cx="350" cy="61" rx="62" ry="36" fill="#e0a465" />
      </svg>
      <CakeSlice className="cake-a" />
      <CakeSlice className="cake-b" />
    </div>
  );
}

/* ---------- app ---------- */
export default function App() {
  const [view, setView] = useState("browse");
  const [query, setQuery] = useState("");
  const [path, setPath] = useState([]);
  const [coll, setColl] = useState(null);
  const [selected, setSelected] = useState(null);
  const [missingId, setMissingId] = useState(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [active, setActive] = useState([]);
  const [have, setHave] = useState([]);
  const [saved, setSaved] = useStored("saved", []);
  const [cart, setCart] = useStored("cart", []);
  const [notes, setNotes] = useStored("notes", {});
  const [bakes, setBakes] = useStored("bakes", []);
  const [units, setUnits] = useStored("units", store.get("cups", false) ? "cups" : "g");
  const [fahrenheit, setFahrenheit] = useStored("fahrenheit", false);
  const [theme, setTheme] = useStored(
    "theme",
    window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light"
  );

  useEffect(() => { document.documentElement.dataset.theme = theme; }, [theme]);
  useEffect(() => { document.title = selected ? `${selected.name} · Bake Inspo` : "Bake Inspo"; }, [selected]);
  useEffect(() => { window.scrollTo(0, 0); }, [selected, view, path.length, coll]);

  // Shareable links: #/r/<recipe-id>, with a friendly message if the id no longer exists
  useEffect(() => {
    const read = () => {
      const m = /^#\/r\/(.+)$/.exec(location.hash);
      const id = m ? decodeURIComponent(m[1]) : null;
      setSelected(id ? byId[id] ?? null : null);
      setMissingId(id && !byId[id] ? id : null);
    };
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);

  const openRecipe = (r) => { location.hash = `/r/${r.id}`; };
  const closeRecipe = () => {
    if (location.hash) history.replaceState(null, "", location.pathname + location.search);
    setSelected(null);
    setMissingId(null);
  };
  const toggleSave = (id) => setSaved(saved.includes(id) ? saved.filter((x) => x !== id) : [...saved, id]);
  const cartItems = cart.map(normCart);
  const listMultOf = (id) => cartItems.find((e) => e.id === id)?.mult ?? null;
  const toggleCart = (id, mult = 1) =>
    setCart(cartItems.some((e) => e.id === id) ? cartItems.filter((e) => e.id !== id) : [...cartItems, { id, mult }]);
  const updateCart = (id, mult) => setCart(cartItems.map((e) => (e.id === id ? { ...e, mult } : e)));
  const toggleFilter = (f) => setActive(active.includes(f) ? active.filter((x) => x !== f) : [...active, f]);
  const setNote = (id, text) => setNotes({ ...notes, [id]: text });
  const addBake = (entry) => setBakes([...bakes, entry]);
  const removeBake = (key) => setBakes(bakes.filter((b) => b.key !== key));
  const go = (v) => { setView(v); setPath([]); setColl(null); setQuery(""); setMenuOpen(false); closeRecipe(); };

  const cardProps = { saved, onOpen: openRecipe, onSave: toggleSave };
  const filterProps = { active, onToggle: toggleFilter, onClear: () => setActive([]) };
  const searching = query.trim().length > 0;
  const results = useMemo(() => searchRecipes(query, recipes), [query]);

  let content;
  if (selected) {
    content = (
      <RecipePage
        key={selected.id}
        recipe={selected}
        fahrenheit={fahrenheit}
        units={units}
        saved={saved.includes(selected.id)}
        onSave={toggleSave}
        listMult={listMultOf(selected.id)}
        onToggleList={toggleCart}
        onUpdateList={updateCart}
        note={notes[selected.id] ?? ""}
        onNote={setNote}
        bakes={bakes}
        onAddBake={addBake}
        onRemoveBake={removeBake}
        cardProps={cardProps}
        onBack={closeRecipe}
      />
    );
  } else if (missingId) {
    content = <Moved id={missingId} cardProps={cardProps} onHome={() => go("browse")} />;
  } else if (view === "about") {
    content = <About />;
  } else if (view === "list") {
    content = <ShoppingList cart={cartItems} units={units} onRemove={(id) => toggleCart(id)} onClear={() => setCart([])} />;
  } else if (view === "bakes") {
    content = <BakesPage bakes={bakes} cardProps={cardProps} onRemove={removeBake} />;
  } else if (view === "pantry") {
    content = <Pantry have={have} setHave={setHave} cardProps={cardProps} />;
  } else if (view === "saved") {
    const list = saved.map((id) => byId[id]).filter(Boolean);
    content = list.length === 0 ? (
      <p className="empty">Nothing saved yet. Tap the ♡ on any recipe.</p>
    ) : (
      <>
        <FilterBar {...filterProps} />
        <RecipeGrid list={list} active={active} cardProps={cardProps} />
      </>
    );
  } else if (searching) {
    content = results.length > 0 ? (
      <>
        <FilterBar {...filterProps} />
        <RecipeGrid list={results} active={active} cardProps={cardProps} />
      </>
    ) : (
      <NoMatch query={query} cardProps={cardProps} onPick={(p) => { setQuery(""); setPath(p); }} />
    );
  } else if (coll) {
    content = <Collection coll={coll} filterProps={filterProps} cardProps={cardProps} onBack={() => setColl(null)} />;
  } else {
    content = (
      <BrowseTree path={path} setPath={setPath} filterProps={filterProps} cardProps={cardProps} onCollection={setColl} />
    );
  }

  return (
    <>
      <Decor />
      <main>
        <nav className={`topbar no-print${menuOpen ? " open" : ""}`} aria-label="Main">
          <button className="menu-btn" aria-expanded={menuOpen} onClick={() => setMenuOpen(!menuOpen)}>☰ Menu</button>
          <div className="links">
            <button aria-current={view === "browse" ? "page" : undefined} onClick={() => go("browse")}>Browse</button>
            <button aria-current={view === "pantry" ? "page" : undefined} onClick={() => go("pantry")}>Pantry</button>
            <button aria-current={view === "saved" ? "page" : undefined} onClick={() => go("saved")}>Saved{saved.length ? ` (${saved.length})` : ""}</button>
            <button aria-current={view === "bakes" ? "page" : undefined} onClick={() => go("bakes")}>Bakes{bakes.length ? ` (${bakes.length})` : ""}</button>
            <button aria-current={view === "list" ? "page" : undefined} onClick={() => go("list")}>List{cart.length ? ` (${cart.length})` : ""}</button>
            <button aria-current={view === "about" ? "page" : undefined} onClick={() => go("about")}>About</button>
          </div>
          <div className="toggles">
            <button onClick={() => setUnits(UNIT_NEXT[units] ?? "g")} aria-label="Change measuring units: grams, cups or ounces">{UNIT_LABEL[units] ?? "Grams"}</button>
            <button onClick={() => setFahrenheit(!fahrenheit)} aria-label="Toggle temperature unit">°{fahrenheit ? "F" : "C"}</button>
            <button onClick={() => setTheme(theme === "dark" ? "light" : "dark")} aria-label="Toggle dark mode">
              {theme === "dark" ? "☀️" : "🌙"}
            </button>
          </div>
        </nav>

        <header className="hero no-print">
          <h1>Bake Inspo</h1>
          {view === "browse" && !selected && !missingId && (
            <>
              <p>Out of ideas? Pick a category, or type what's in your pantry.</p>
              <input
                type="search"
                className="search"
                placeholder="Search by ingredient: lemon, banana, chocolate"
                value={query}
                onChange={(e) => { setQuery(e.target.value); if (selected) closeRecipe(); }}
                aria-label="Search recipes by ingredient"
              />
            </>
          )}
        </header>

        {content}
      </main>
    </>
  );
}
