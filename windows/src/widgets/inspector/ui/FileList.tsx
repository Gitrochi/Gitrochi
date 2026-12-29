import { FILE_ROW_HEIGHT, FILE_ROW_PITCH, visibleFileRange } from "../lib/visible-file-range";
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { changeId, type FileChange, type LineStat, renameCaption, StatusBadge, treeRows } from "@/entities/git";
import { t } from "@/shared/i18n";
import { FileFolderRow, fileIndent, FileRow, type MenuItem, showContextMenu, useFileViewMode } from "@/shared/ui";

/** 변경 파일 목록. 트리 모드에서는 폴더를 접고 펼 수 있고, 폴더 단위로 스테이지·언스테이지할 수 있다. */
export function ChangeList({
  changes,
  isSelected,
  stats = {},
  action,
  onOpen,
  menu,
  folderMenu,
  onVisible,
}: {
  changes: FileChange[];
  isSelected: (c: FileChange) => boolean;
  stats?: Record<string, LineStat>;
  /** An icon on the hovered or focused row; with a label, words on every row (Mark as resolved) */
  action?: { icon: ReactNode; tip: string; label?: string; run: (files: FileChange[]) => void };
  onOpen: (c: FileChange) => void;
  menu: (c: FileChange) => MenuItem[];
  /** 트리의 폴더 줄 우클릭 메뉴(경로는 저장소 기준) */
  folderMenu?: (path: string) => MenuItem[];
  /** The files whose rows are on screen, each time they change */
  onVisible?: (files: FileChange[]) => void;
}) {
  const mode = useFileViewMode();
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());

  const fileRow = (c: FileChange, depth: number | null) => (
    <FileRow
      key={changeId(c)}
      path={c.path}
      oldPath={c.oldPath}
      badge={<StatusBadge kind={c.kind} />}
      rename={renameCaption(c)}
      selected={isSelected(c)}
      showFolder={depth == null}
      stat={stats[c.path]}
      indent={fileIndent(depth)}
      action={action && { icon: action.icon, tip: action.tip, label: action.label, run: () => action.run([c]) }}
      open={() => onOpen(c)}
      // Space stages or unstages where the list has that action, and opens the file elsewhere
      space={action ? () => action.run([c]) : undefined}
      menu={(e) => showContextMenu(e, menu(c))}
    />
  );

  const rows = useMemo(() => mode === "tree" ? treeRows(changes, collapsed) : changes.map((change) => ({ id: changeId(change), kind: "file" as const, change, depth: 0 })), [changes, collapsed, mode]);

  const toggle = (p: string) => {
    const s = new Set(collapsed);
    if (s.has(p)) s.delete(p);
    else s.add(p);
    setCollapsed(s);
  };
  const latest = useRef(onVisible);
  latest.current = onVisible;
  const reportRows = useCallback((visible: typeof rows) => latest.current?.(visible.flatMap((r) => (r.kind === "file" ? [r.change] : []))), []);
  return (
    <VisibleFileRows rows={rows} onVisible={reportRows} render={(r) =>
        r.kind === "folder" ? (
          <FileFolderRow
            key={r.id}
            name={r.name}
            count={r.files.length}
            depth={r.depth}
            expanded={!collapsed.has(r.path)}
            toggle={() => toggle(r.path)}
            menu={folderMenu ? (e) => showContextMenu(e, folderMenu(r.path)) : undefined}
            action={action && { icon: action.icon, tip: action.tip + t(" — whole folder"), run: () => action.run(r.files) }}
          />
        ) : (
          fileRow(r.change, mode === "list" ? null : r.depth)
        )
      } />
  );
}


/** 전체 목록 높이는 유지하고 스크롤 근처의 행만 만들어 변경 화면 진입 비용을 제한한다. */
function VisibleFileRows<T extends { id: string }>({ rows, render, onVisible }: { rows: T[]; render: (row: T) => ReactNode; onVisible: (rows: T[]) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [range, setRange] = useState({ first: 0, last: 40 });
  const virtual = rows.length > 120;
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element || !virtual) return;
    let scroll = element.parentElement;
    while (scroll && !/(auto|scroll)/.test(getComputedStyle(scroll).overflowY)) scroll = scroll.parentElement;
    if (!scroll) return;
    const viewport = scroll;
    const update = () => {
      const offset = Math.max(0, viewport.getBoundingClientRect().top - element.getBoundingClientRect().top);
      const stack = viewport.closest<HTMLElement>(".shared-stack");
      const natural = !!stack && getComputedStyle(stack).overflowY === "visible";
      const { first, last } = visibleFileRange(rows.length, offset, viewport.clientHeight, document.documentElement.clientHeight || window.innerHeight, !natural);
      setRange((old) => old.first === first && old.last === last ? old : { first, last });
    };
    update();
    viewport.addEventListener("scroll", update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(viewport); observer.observe(element);
    return () => { viewport.removeEventListener("scroll", update); observer.disconnect(); };
  }, [virtual, rows.length]);
  useEffect(() => onVisible(virtual ? rows.slice(range.first, range.last) : rows), [rows, virtual, range, onVisible]);
  useEffect(() => () => onVisible([]), [onVisible]);
  // rows are 28px with the board's 4px between them
  if (!virtual) return <div className="col file-list">{rows.map(render)}</div>;
  return <div ref={ref} className="file-list-virtual" style={{ height: Math.max(0, rows.length * FILE_ROW_PITCH - (FILE_ROW_PITCH - FILE_ROW_HEIGHT)) }} data-total-rows={rows.length}>
    {rows.slice(range.first, range.last).map((row, index) => <div key={row.id} className="file-list-virtual-row" style={{ top: (range.first + index) * FILE_ROW_PITCH, height: FILE_ROW_HEIGHT }}>{render(row)}</div>)}
  </div>;
}
