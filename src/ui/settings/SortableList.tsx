import { SettingsGroup } from "./Rows";
import { Easing, View, signal } from "nsh";
import { createAnimatedValue, effect } from "nsh";
import { moveProviderTo, removeProvider, settings, type ProviderInstance } from "../../settings";
import { ProviderExpander } from "./ChannelEditor";
/** The one channel list: no type groups — the array order IS the display
 * order and the priority order, so any channel drags anywhere, an AI
 * channel to the very top included. Grouping was tried and abandoned
 * here: it read tidy but made cross-type priority physically
 * unreachable, and priority order is the thing this page exists for. */
/** The lift-off scale of the row being dragged: the reorder idiom of every
 * shell list (XAML's own included) — pressed rows grow a breath and cast
 * the deeper shadow, so the eye tracks the card, not the gap. */
const DRAG_SCALE = 1.02;
/** The give-way displacement ease: standard-curve fast-out-slow-in —
 * Fluent's reorder timing is not published, but its motion guidance
 * ("fast in, slow out, never bounce") is, and a spring here overshoots
 * rows into each other on fast drags; 160ms covers a full row stride. */
const GIVE_WAY_MS = 160;
/** Settling the dropped row back into its slot: a soft spring — the drop
 * is the one place overshoot reads as physical rather than wrong. */
const SETTLE_SPRING = { stiffness: 500, damping: 34, mass: 1 };

/* Channel add/remove choreographs after XAML's AddDeleteThemeTransition,
   read out of the authoritative source: the uxtheme "Animations" theme
   tables that XAML's own ThemeGenerator consumes at runtime (extracted
   live via GetThemeAnimationTransform/GetThemeTimingFunction — the same
   APIs, the same numbers):

     DELETEFROMLIST/DELETED    scale→0.85 + opacity→0 over 120ms,
                               scale on KeySpline (0.11,0.5)(0.24,0.96),
                               opacity linear, both starting at t=0
     DELETEFROMLIST/REMAINING  translate home over 400ms on KeySpline
                               (0.1,0.9)(0.2,1.0), starting at t=60ms —
                               overlapping the tail of the exit, not
                               waiting for it
     ADDTOLIST/ADDED           invisible hold until t=240ms, then
                               scale 0.85→1.0 + opacity 0→1 over 120ms,
                               scale on the decelerate spline,
                               opacity linear

   The implementation inverts cause and effect: the array commits at the
   survivors' takeoff instant so the model is never inconsistent, a
   measured ghost of the row is overlaid where it stood and plays the
   exit storyboard, and the survivors carry a compensating negative
   displacement that eases back to zero on the REMAINING timeline —
   visually indistinguishable from the real storyboards. */
const REMOVE_EXIT_MS = 120;
const REMOVE_COMMIT_MS = 60;
const REMOVE_SLIDE_MS = 400;
const REMOVE_TOTAL_MS = REMOVE_COMMIT_MS + REMOVE_SLIDE_MS;

interface RemovalGhost {
  id: string;
  instance: ProviderInstance;
  top: number;
  height: number;
  opacity: any;
  scale: any;
}
const removalGhosts = signal<RemovalGhost[]>([]);
/** Wired by SortableChannelList (which owns the row measurements); the
 * delete button lives inside the expander, far below it in the tree. */
let beginChannelRemoval: (id: string) => void = (id) => removeProvider(id);

export function SortableChannelList(props: { scrollRefBox: { current: any; offsetY?: number }; onInspect?: (id: string) => void }) {
  const items = () => settings().providers;
  const dragId = signal<string | null>(null);
  const refs: Record<string, any> = {};
  /** Per-row animated values, created once per row lifetime — the keyed
   * <Each> keeps the row element alive as long as the instance does, so
   * these never churn. translateY carries the give-way displacement and
   * the drag follow; lift drives the lift-off scale. */
  const rowAnims: Record<string, { translateY: any; lift: any }> = {};
  const animOf = (id: string) => {
    let entry = rowAnims[id];
    if (!entry) {
      entry = { translateY: createAnimatedValue(0), lift: createAnimatedValue(1) };
      rowAnims[id] = entry;
    }
    return entry;
  };
  let containerRef: any = null;
  let armed: { id: string; startY: number } | null = null;
  /** Canonical row slots in page coordinates, scroll-adjusted live while
   * the auto-scroll shifts the content — measure() does not include
   * transforms, so the lift-off measurement stays valid as rows displace;
   * only scrolling invalidates it, and the tick corrects for that. */
  let dragRows: Array<{ id: string; top: number; bottom: number }> = [];
  let dragInsert = 0;
  let suppressUntil = 0;
  let dragHome = { top: 0, height: 0 };
  let grabOffset = 0;
  /** The give-way targets currently in force: unchanged rows must not be
   * re-animated per mouse frame — restarting a timing every frame would
   * jitter the displacement forever instead of easing once. */
  const giveTargets = new Map<string, number>();
  let scrollTimer: ReturnType<typeof setInterval> | null = null;
  let lastCursorY = 0;

  const measureRows = async () => {
    const rows: Array<{ id: string; top: number; bottom: number }> = [];
    for (const key of Object.keys(refs)) {
      const ref = refs[key];
      if (!ref) continue;
      const m = await ref.measure();
      if (m) rows.push({ id: key, top: m.pagePosition.y, bottom: m.pagePosition.y + m.bounds.size.height });
    }
    rows.sort((a, b) => a.top - b.top);
    return rows;
  };

  /* The removal choreography, wired module-wide so the delete button deep
     inside each expander can reach it. Everything hangs off one measured
     frame: the row's position and height, taken BEFORE the array mutates,
     because afterwards there is nothing left to measure. */
  beginChannelRemoval = (id: string) => {
    if (removalGhosts().some((ghost) => ghost.id === id)) return;
    const before = settings().providers.map((entry) => entry.id);
    const ref = refs[id];
    const instance = settings().providers.find((entry) => entry.id === id);
    if (!ref || !instance || !containerRef) {
      removeProvider(id);
      return;
    }
    void (async () => {
      const m = await ref.measure();
      const mc = await containerRef.measure();
      if (!m || !mc) {
        removeProvider(id);
        return;
      }
      const height = m.bounds.size.height;
      const top = m.pagePosition.y - mc.pagePosition.y;
      const opacity = createAnimatedValue(1);
      const scale = createAnimatedValue(1);
      removalGhosts.set([...removalGhosts(), { id, instance: { ...instance }, top, height, opacity, scale }]);
      // The exit storyboard: shrink to 0.85 on its own keyspline while
      // fading linearly — both over 120ms, both starting now.
      opacity.keyframes([1, 0], { duration: REMOVE_EXIT_MS, easing: "linear" });
      scale.keyframes([1, 0.85], { duration: REMOVE_EXIT_MS, easing: Easing.bezier(0.11, 0.5, 0.24, 0.96) });
      // The survivors hold the negative compensation for the hold beat,
      // then glide home over 400ms on the decelerate spline — REMAINING
      // starts at t=60, the same instant the array commit lands the jump
      // that the compensation erases.
      const survivors = before.slice(before.indexOf(id) + 1).filter((entry) => entry !== id);
      /* The survivors' compensation cannot be a keyframes track: CSS
         keyframes apply the first frame's value from t=0, so a plateau
         keyed at REMOVE_COMMIT_MS / REMOVE_TOTAL_MS still displaces the
         rows for the whole hold, and with the wrong sign at that. XAML's
         REMAINING instead does nothing until the commit, then re-anchors
         the row to where it visually stood (the layout jumped up by
         shift, so translateY jumps to +shift in the very same frame,
         erasing the jump) and glides home over 400ms, the finishDrag
         re-anchor pattern exactly. shift is measured off the first
         survivor so inter-row spacing counts fully, not just the removed
         row's own height. */
      let shift = height;
      if (survivors.length > 0) {
        const nextRef = refs[survivors[0]];
        if (nextRef) {
          const nextMeasure = await nextRef.measure();
          if (nextMeasure) shift = nextMeasure.pagePosition.y - m.pagePosition.y;
        }
      }
      setTimeout(() => {
        removeProvider(id);
        for (const sid of survivors) {
          const anim = rowAnims[sid];
          if (!anim) continue;
          anim.translateY.set(shift);
          void anim.translateY.timing(0, { duration: REMOVE_SLIDE_MS, easing: Easing.bezier(0.1, 0.9, 0.2, 1.0) });
        }
      }, REMOVE_COMMIT_MS);
      setTimeout(() => {
        removalGhosts.set(removalGhosts().filter((ghost) => ghost.id !== id));
      }, REMOVE_TOTAL_MS + 60);
    })();
  };

  /** The exact final arrangement the pending slot describes: ids in
   * post-drop order and each row's final resting top, computed from the
   * canonical layout with REAL heights — expanded rows are taller, and
   * the stride must be the row's own height, never the dragged row's. */
  const finalArrangement = (insert: number) => {
    const id = dragId()!;
    const others = dragRows.filter((row) => row.id !== id).sort((a, b) => a.top - b.top);
    const order = others.map((row) => row.id);
    order.splice(Math.min(insert, order.length), 0, id);
    const listTop = dragRows.reduce((min, row) => Math.min(min, row.top), Infinity);
    const heights = new Map(dragRows.map((row) => [row.id, row.bottom - row.top]));
    const finalTops = new Map<string, number>();
    let cursor = listTop;
    for (const rowId of order) {
      finalTops.set(rowId, cursor);
      cursor += heights.get(rowId) ?? dragHome.height;
    }
    return { finalTops, listTop };
  };

  /** Recomputes the insertion slot and every give-way target from the
   * cursor position. Runs from the mouse move AND from the auto-scroll
   * tick — content sliding under a stationary cursor changes the slot
   * exactly as moving the cursor does. */
  const updateDrag = (y: number) => {
    const id = dragId();
    if (!id) return;
    const others = dragRows.filter((row) => row.id !== id).sort((a, b) => a.top - b.top);
    let insert = others.length;
    for (let index = 0; index < others.length; index++) {
      if (y < (others[index].top + others[index].bottom) / 2) {
        insert = index;
        break;
      }
    }
    dragInsert = insert;
    // The follow: clamped inside the list's span so the card cannot be
    // dragged into nowhere — the grip stays under the cursor everywhere
    // inside the range, and at the edges the card stops honestly.
    const anim = rowAnims[id];
    const listTop = dragRows.reduce((min, row) => Math.min(min, row.top), Infinity);
    const listBottom = dragRows.reduce((max, row) => Math.max(max, row.bottom), -Infinity);
    const clampedTop = Math.max(listTop, Math.min(y - grabOffset, listBottom - dragHome.height));
    if (anim) anim.translateY.set(clampedTop - dragHome.top);
    // The give-way: each row slides to make room — displacement is the
    // delta between its canonical top and its final resting top, exact
    // per-row even with uneven heights (expanded rows count full).
    const { finalTops } = finalArrangement(insert);
    for (const row of others) {
      const target = (finalTops.get(row.id) ?? row.top) - row.top;
      if (giveTargets.get(row.id) !== target) {
        giveTargets.set(row.id, target);
        const otherAnim = rowAnims[row.id];
        if (otherAnim) void otherAnim.translateY.timing(target, { duration: GIVE_WAY_MS, easing: Easing.bezier(0, 0, 0, 1) });
      }
    }
  };

  const stopAutoScroll = () => {
    if (scrollTimer) {
      clearInterval(scrollTimer);
      scrollTimer = null;
    }
  };

  /** Edge auto-scroll, continuous: while the cursor rests within 48px of
   * the viewport's top or bottom the list slides. Scrolling shifts the
   * content under the cursor, so the canonical rows shift with it and
   * the slot recomputes — the card keeps tracking honestly even with a
   * perfectly still hand. */
  const tickAutoScroll = async () => {
    const scroll = props.scrollRefBox.current;
    const id = dragId();
    if (!scroll || !id) {
      stopAutoScroll();
      return;
    }
    const sm = await scroll.measure();
    if (!sm) return;
    const viewTop = sm.pagePosition.y;
    const viewBottom = viewTop + sm.bounds.size.height;
    const y = lastCursorY;
    let delta = 0;
    if (y < viewTop + 48) delta = -Math.max(2, Math.ceil((viewTop + 48 - y) / 6));
    else if (y > viewBottom - 48) delta = Math.max(2, Math.ceil((y - (viewBottom - 48)) / 6));
    if (delta === 0) return;
    const currentOffset = props.scrollRefBox.offsetY ?? 0;
    scroll.scrollTo({ y: currentOffset + delta, animated: false });
    props.scrollRefBox.offsetY = currentOffset + delta;
    // Content moved: the canonical slots move with it. The cursor did
    // not, so the dragged card stays put visually — which IS the correct
    // follow once the slots underneath slide.
    dragRows = dragRows.map((row) => ({ ...row, top: row.top - delta, bottom: row.bottom - delta }));
    dragHome = { ...dragHome, top: dragHome.top - delta };
    updateDrag(y);
  };

  const startAutoScroll = () => {
    if (scrollTimer) return;
    scrollTimer = setInterval(() => void tickAutoScroll(), 16);
  };

  const finishDrag = (commit: boolean) => {
    const id = dragId();
    const insert = dragInsert;
    const rows = dragRows;
    const home = { ...dragHome };
    armed = null;
    dragRows = [];
    dragId.set(null);
    stopAutoScroll();
    // Every give-way target clears at once: the array order underneath
    // swaps into exactly the positions the displacements were previewing,
    // so zero IS the resting value — resetting without animation lands
    // rows pixel-perfect with no snap.
    giveTargets.clear();
    if (commit && id != null) {
      suppressUntil = Date.now() + 400;
      const array = [...settings().providers];
      const from = array.findIndex((entry) => entry.id === id);
      const anim = rowAnims[id];
      for (const key of Object.keys(rowAnims)) {
        if (key !== id) rowAnims[key].translateY.set(0);
      }
      if (from < 0 || array.length <= 1) {
        if (anim) {
          anim.translateY.set(0);
          void anim.lift.timing(1, { duration: 120, easing: Easing.bezier(0, 0, 0, 1) });
        }
        return;
      }
      let target = insert;
      if (target > array.length - 1) target = array.length - 1;
      if (target < 0) target = array.length - 1;
      // The settle: the commit rewrites the array and the row's SLOT
      // jumps home — but the eye expects the card to glide the last
      // stretch. translateY re-anchors to keep the card exactly where
      // the drop left it (slot-shift compensated), then spring-releases
      // to zero. Computed BEFORE the commit reorders anything.
      const before = dragInsert;
      const othersPre = rows.filter((row) => row.id !== id).sort((a, b) => a.top - b.top);
      const orderPre = othersPre.map((row) => row.id);
      orderPre.splice(Math.min(before, orderPre.length), 0, id);
      const listTopPre = rows.reduce((min, row) => Math.min(min, row.top), Infinity);
      const heightsPre = new Map(rows.map((row) => [row.id, row.bottom - row.top]));
      let cursorPre = listTopPre;
      let slotTop = home.top;
      for (const rowId of orderPre) {
        if (rowId === id) {
          slotTop = cursorPre;
          break;
        }
        cursorPre += heightsPre.get(rowId) ?? home.height;
      }
      if (target !== from) moveProviderTo(id, target);
      if (anim) {
        const slotShift = slotTop - home.top;
        void anim.translateY.getValue().then((value: number) => {
          anim.translateY.set(value - slotShift);
          void anim.translateY.spring(0, SETTLE_SPRING);
        });
        void anim.lift.timing(1, { duration: 160, easing: Easing.bezier(0, 0, 0, 1) });
      }
    } else if (id != null) {
      // Cancelled: the array never moved, so home is still the resting
      // slot — every row glides back, not just the card: an instant reset
      // here would snap the give-way displacements shut like a trapdoor.
      for (const key of Object.keys(rowAnims)) {
        if (key !== id) void rowAnims[key].translateY.timing(0, { duration: GIVE_WAY_MS, easing: Easing.bezier(0, 0, 0, 1) });
      }
      const anim = rowAnims[id];
      if (anim) {
        void anim.translateY.spring(0, SETTLE_SPRING);
        void anim.lift.timing(1, { duration: 160, easing: Easing.bezier(0, 0, 0, 1) });
      }
    }
  };

  const onListMouseMove = async (e: any) => {
    if (!armed && !dragId()) return;
    lastCursorY = e.pagePosition.y;
    if (e.pressedButton !== "left") {
      if (dragId()) finishDrag(true);
      else armed = null;
      return;
    }
    if (!dragId()) {
      if (!armed || Math.abs(e.pagePosition.y - armed.startY) <= 4) return;
      const rows = await measureRows();
      if (rows.length === 0) return;
      dragRows = rows;
      const homeRow = rows.find((row) => row.id === armed!.id);
      if (!homeRow) return;
      dragHome = { top: homeRow.top, height: homeRow.bottom - homeRow.top };
      grabOffset = e.pagePosition.y - homeRow.top;
      dragId.set(armed.id);
      const anim = rowAnims[armed.id];
      if (anim) void anim.lift.timing(DRAG_SCALE, { duration: 120, easing: Easing.bezier(0, 0, 0, 1) });
      startAutoScroll();
    }
    updateDrag(e.pagePosition.y);
  };

  return (
    <View>
      <View
        ref={(ref: any) => (containerRef = ref)}
        style={{ position: "relative" }}
        onMouseMove={(e: any) => void onListMouseMove(e)}
        onMouseUp={() => {
          if (dragId()) finishDrag(true);
          else armed = null;
        }}
      >
        <SettingsGroup>
          {/* Keyed rows: the expander of an instance lives as long as its
              id does. Plain `.map` would re-create every expander (and
              every toggle inside them) on ANY settings write — typing one
              character into a field — destroying their animations and
              their expanded state. `item` arrives as an accessor that
              follows the instance as it is patched. */}
          <Each of={items()} key={(instance: ProviderInstance) => instance.id}>
            {(instance: () => ProviderInstance) => (
              <DraggableChannelRow
                instance={instance}
                first={() => items()[0]?.id === instance().id}
                onInspect={props.onInspect}
                anim={animOf(instance().id)}
                dragging={() => dragId() === instance().id}
                registerRef={(ref: any) => {
                  refs[instance().id] = ref;
                }}
                armDrag={(e: any) => {
                  armed = { id: instance().id, startY: e.pagePosition.y };
                }}
                isPressSuppressed={() => Date.now() < suppressUntil}
              />
            )}
          </Each>
          {/* The fading ghosts of removed rows: absolutely overlaid where
              the row stood, frozen in the state the user left it (the
              delete button lives inside the expanded panel, so ghosts
              render open). They are inert — the 250ms they survive is
              shorter than any meaningful interaction, exactly why XAML
              strips hit-testing on its own transitioning elements. */}
          {removalGhosts().map((ghost) => (
            <View
              style={{
                position: "absolute",
                top: ghost.top,
                left: 0,
                right: 0,
                height: ghost.height,
                overflow: "hidden",
                opacity: ghost.opacity,
                transformOrigin: "center center",
                transform: [{ scaleX: ghost.scale }, { scaleY: ghost.scale }],
              }}
            >
              <ProviderExpander item={() => ghost.instance} startOpen />
            </View>
          ))}
        </SettingsGroup>
      </View>
    </View>
  );
}

/** One channel row with its drag chrome: the translateY that the give-way
 * and the follow drive, the lift that raises it above its siblings while
 * held (zIndex + deeper shadow + the 2% grow), and a rounded clip so the
 * shadowed silhouette is a card rather than a rectangle. The expander
 * inside knows nothing of any of this — drag is a property of the list,
 * not of the row's content. */
function DraggableChannelRow(props: {
  instance: () => ProviderInstance;
  first?: () => boolean;
  onInspect?: (id: string) => void;
  anim: { translateY: any; lift: any };
  dragging: () => boolean;
  registerRef: (ref: any) => void;
  armDrag: (e: any) => void;
  isPressSuppressed: () => boolean;
}) {
  /* `lift` IS the lift-off scale itself (rest exactly 1, held DRAG_SCALE).
     Every transform scale in this app must be a plain animated value bound
     to scaleX/scaleY pairs: composite add/multiply nodes and the unified
     `{ scale }` key were measured on recordings to never paint, while a
     keyframed or timed value on scaleX/scaleY is the proven path (the
     dialog pop, the toggle caps). */
  const liftScale = props.anim.lift;
  /* The entrance, per the uxtheme ADDTOLIST/ADDED tables: an invisible
     hold for the first 240ms (in a real list that window is where the
     AFFECTED rows slide apart to make room — rows here only ever append
     to the tail, so the hold is pure beat), then scale 0.85→1.0 on the
     decelerate spline while opacity fades 0→1 linearly, both over
     120ms. Mount-only: effect() evaluates once with no reactive reads. */
  const ADD_HOLD_MS = 240;
  const ADD_PLAY_MS = 120;
  const ADD_TOTAL_MS = ADD_HOLD_MS + ADD_PLAY_MS;
  const enterOpacity = createAnimatedValue(0);
  const enterScale = createAnimatedValue(0.85);
  effect(() => {
    enterOpacity.keyframes(
      [
        { offset: 0, value: 0 },
        { offset: ADD_HOLD_MS / ADD_TOTAL_MS, value: 0, easing: "linear" },
        { offset: 1, value: 1 },
      ],
      { duration: ADD_TOTAL_MS },
    );
    enterScale.keyframes(
      [
        { offset: 0, value: 0.85 },
        { offset: ADD_HOLD_MS / ADD_TOTAL_MS, value: 0.85, easing: Easing.bezier(0.1, 0.9, 0.2, 1.0) },
        { offset: 1, value: 1 },
      ],
      { duration: ADD_TOTAL_MS },
    );
  });
  return (
    <View
      ref={props.registerRef}
      style={{
        // The dragged row must paint over the rows it crosses. Only one
        // row is ever held, so a reactive zIndex keyed on dragging()
        // never contends.
        zIndex: props.dragging() ? 10 : 0,
        position: "relative",
        opacity: enterOpacity,
        transformOrigin: "center center",
        transform: [{ translateY: props.anim.translateY }, { scaleX: enterScale }, { scaleY: enterScale }],
        borderRadius: 8,
      }}
    >
      <View
        style={{
          transformOrigin: "center center",
          transform: [{ scaleX: liftScale }, { scaleY: liftScale }],
          borderRadius: 8,
        // The held card floats: the deeper shadow XAML raises on drag
        // (the reorder affordance of the shell's own lists). The shadow
        // appears and disappears with the drag — a hard edge is correct
        // here: at 120ms the lift-in read is dominated by the scale
        // motion, and a shadow mid-fade just reads as dirt.
          boxShadow: props.dragging()
            ? [
                { x: 0, y: 8, blur: 24, color: "rgba(0,0,0,0.28)" },
                { x: 0, y: 2, blur: 6, color: "rgba(0,0,0,0.20)" },
              ]
            : undefined,
        }}
      >
      <ProviderExpander
        remove={beginChannelRemoval}
        item={props.instance}
        first={props.first}
        dragging={props.dragging}
        onInspect={props.onInspect}
        armDrag={props.armDrag}
        isPressSuppressed={props.isPressSuppressed}
      />
      </View>
    </View>
  );
}
