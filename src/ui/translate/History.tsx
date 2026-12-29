import { Clipboard, Scroll, Text, View, signal } from "nsh";
import { settings } from "../../settings";
import { records, historyError, historyOpen, saveRecords, type RecordItem } from "../../core/history";
import { openRecord } from "../../core/session";
import { languageName } from "../../languages";
import { actions } from "../../core/actions";
import {
  FLUENT_FONT,
  FluentButton,
  FluentInfoBar,
  FluentTextBox,
  IconButton,
  IconImage,
  colors,
  radii,
  COLOR_TRANSITION,
} from "../common";

function formatRelativeTime(timestamp: number): string {
  const diff = Date.now() - timestamp;
  if (diff < 60_000) return "刚刚";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  const d = new Date(timestamp);
  const now = new Date();
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  if (d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate()) {
    return `今天 ${hh}:${mm}`;
  }
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (d.getFullYear() === yesterday.getFullYear() && d.getMonth() === yesterday.getMonth() && d.getDate() === yesterday.getDate()) {
    return `昨天 ${hh}:${mm}`;
  }
  return `${d.getMonth() + 1}/${d.getDate()} ${hh}:${mm}`;
}

function actionLabel(id: string): string {
  return actions.find((a) => a.value === id)?.title ?? "翻译";
}

function HistoryCard(props: {
  item: () => RecordItem;
  onToggleFav: () => void;
  onDelete: () => void;
}) {
  const copied = signal(false);
  const copy = async () => {
    const out = props.item().translation;
    if (!out || (await Clipboard.writeText(out)) === "failed") return;
    copied.set(true);
    setTimeout(() => copied.set(false), 1200);
  };
  const meta = () => {
    const row = props.item();
    const pair = row.from && row.to ? `${languageName(row.from)} → ${languageName(row.to)}` : "";
    const act = row.action && row.action !== "translate" ? actionLabel(row.action) : "";
    return [row.name, act, pair, formatRelativeTime(row.time)].filter(Boolean).join(" · ");
  };

  return (
    <View
      style={[{
        borderRadius: radii.overlay,
        borderWidth: 1,
        borderColor: colors.cardStroke,
        backgroundColor: colors.cardFill,
        marginBottom: 8,
        overflow: "hidden",
      }, COLOR_TRANSITION]}
    >
      <View
        class="flex-row items-center"
        style={{
          paddingLeft: 12,
          paddingRight: 6,
          paddingTop: 6,
          paddingBottom: 4,
          borderBottomWidth: 1,
          borderBottomColor: colors.expanderDivider,
        }}
      >
        <Text
          class="flex-1"
          style={{ fontFamily: FLUENT_FONT, fontSize: 11.5, color: colors.textTertiary, numberOfLines: 1 }}
        >
          {meta()}
        </Text>
        <View class="flex-row items-center" style={{ gap: 1 }}>
          <IconButton
            name={copied() ? "check" : "copy"}
            size={14}
            box={26}
            color={copied() ? colors.systemSuccess : colors.textSecondary}
            tooltip={copied() ? "已复制" : "复制译文"}
            accessibilityLabel="复制译文"
            onPress={() => void copy()}
          />
          <IconButton
            name={props.item().favorite ? "star-filled" : "star"}
            size={14}
            box={26}
            color={props.item().favorite ? colors.systemCaution : colors.textSecondary}
            tooltip={props.item().favorite ? "取消收藏" : "收藏"}
            accessibilityLabel={props.item().favorite ? "取消收藏" : "收藏"}
            onPress={props.onToggleFav}
          />
          <IconButton
            name="trash"
            size={14}
            box={26}
            color={colors.textSecondary}
            tooltip="删除记录"
            accessibilityLabel="删除"
            onPress={props.onDelete}
          />
        </View>
      </View>
      <View
        role="button"
        accessibilityLabel="打开记录"
        onPress={() => openRecord(props.item())}
        style={[{ paddingHorizontal: 14, paddingVertical: 11 }, COLOR_TRANSITION]}
        hoverStyle={{ backgroundColor: colors.subtleFillSecondary }}
        activeStyle={{ backgroundColor: colors.subtleFillTertiary }}
      >
        <Text style={{ fontFamily: FLUENT_FONT, color: colors.textSecondary, fontSize: 12.5, lineHeight: 19, numberOfLines: 2 }}>
          {props.item().text}
        </Text>
        <Text
          style={{
            fontFamily: FLUENT_FONT,
            color: colors.textPrimary,
            fontSize: 14,
            lineHeight: 21,
            marginTop: 6,
            numberOfLines: 4,
            userSelect: "text",
          }}
        >
          {props.item().translation}
        </Text>
      </View>
    </View>
  );
}

export function History() {
  const search = signal("");
  const favorites = signal(false);
  const confirm = signal(false);
  const matches = () =>
    records().filter(
      (row) =>
        (!favorites() || row.favorite) &&
        (row.text + " " + row.translation + " " + row.name).toLowerCase().includes(search().trim().toLowerCase()),
    );
  const clear = () => {
    if (confirm()) {
      saveRecords([]);
      confirm.set(false);
      return;
    }
    confirm.set(true);
    setTimeout(() => confirm.set(false), 3000);
  };

  return (
    <View class="flex-1" style={{ paddingHorizontal: 14, paddingTop: 4, paddingBottom: 12, gap: 10 }}>
      {/* Header row: WinUI back button + title + count + filter/clear actions */}
      <View class="flex-row items-center" style={{ gap: 6 }}>
        <IconButton
          compact
          name="arrow-back"
          size={15}
          accessibilityLabel="返回翻译"
          tooltip="返回翻译 (Esc)"
          onPress={() => historyOpen.set(false)}
        />
        <Text style={{ fontFamily: FLUENT_FONT, fontSize: 15, fontWeight: "600", color: colors.textPrimary }}>
          翻译历史
        </Text>
        <Text style={{ fontFamily: FLUENT_FONT, fontSize: 12, color: colors.textTertiary }}>
          {`${matches().length} 条`}
        </Text>
        <View class="flex-1" />
        <FluentButton
          small
          accent={favorites()}
          icon={favorites() ? "star-filled" : "star"}
          label={favorites() ? "仅收藏" : "收藏"}
          accessibilityLabel={favorites() ? "显示全部历史" : "只看收藏"}
          onPress={() => favorites.set(!favorites())}
        />
        <View style={{ width: 2 }} />
        <FluentButton
          small
          subtle={!confirm()}
          destructive={confirm()}
          disabled={records().length === 0}
          icon={confirm() ? "trash" : undefined}
          label={confirm() ? "确认清空" : "清空"}
          onPress={clear}
        />
      </View>

      {/* Search bar with inline icon & clear button */}
      <View style={{ position: "relative" }}>
        <FluentTextBox
          value={search}
          placeholder="搜索原文、译文或渠道…"
          paddingRight={search() ? 56 : 32}
          onChange={(v) => search.set(v)}
        />
        <View class="flex-row items-center" style={{ position: "absolute", right: 4, top: 2, height: 28, gap: 2 }}>
          <If when={Boolean(search())}>
            <IconButton
              name="close"
              size={11}
              box={24}
              color={colors.textSecondary}
              accessibilityLabel="清除搜索"
              onPress={() => search.set("")}
            />
          </If>
          <View class="items-center justify-center" style={{ width: 26, height: 26, pointerEvents: "none" }}>
            <IconImage name="search" size={14} color={colors.textSecondary} />
          </View>
        </View>
      </View>

      <If when={!!historyError() || !settings().historyEnabled || settings().privateMode}>
        <FluentInfoBar
          compact
          severity={historyError() ? "error" : "info"}
          message={historyError() || "当前不记录新翻译，可在「设置 → 阅读与 AI」中开启历史或关闭无痕模式"}
        />
      </If>

      <If
        when={!matches().length}
        else={
          <Scroll class="flex-1">
            <Each of={matches()} key={(r: RecordItem) => String(r.time) + r.name}>
              {(item: () => RecordItem) => (
                <HistoryCard
                  item={item}
                  onToggleFav={() => saveRecords(records().map((r) => (r === item() ? { ...r, favorite: !r.favorite } : r)))}
                  onDelete={() => saveRecords(records().filter((r) => r !== item()))}
                />
              )}
            </Each>
          </Scroll>
        }
      >
        <View class="flex-1 items-center justify-center" style={{ paddingBottom: 28 }}>
          <View
            class="items-center justify-center"
            style={{
              width: 44,
              height: 44,
              borderRadius: 22,
              backgroundColor: colors.cardFill,
              borderWidth: 1,
              borderColor: colors.cardStroke,
            }}
          >
            <IconImage name={favorites() ? "star" : "history"} size={20} color={colors.textTertiary} />
          </View>
          <Text style={{ fontFamily: FLUENT_FONT, fontSize: 13.5, color: colors.textSecondary, marginTop: 10 }}>
            没有匹配的记录
          </Text>
          <If when={Boolean(search()) || favorites()}>
            <View style={{ marginTop: 10 }}>
              <FluentButton
                small
                label="重置筛选"
                onPress={() => {
                  search.set("");
                  favorites.set(false);
                }}
              />
            </View>
          </If>
        </View>
      </If>
    </View>
  );
}
