import { addColumnAfter, addColumnBefore, addRowAfter, addRowBefore, chain, type RichEditorSession, scrollIntoView, setTextSelection } from "nsh/base";
import { nodeSize, type Node } from "./outline";

interface Table {
  pos: number;
  node: Node;
}

interface Cell {
  pos: number;
  row: number;
  col: number;
  rowspan: number;
  colspan: number;
}

function cellGrid({ pos, node }: Table) {
  const grid: Cell[][] = [];
  const at = new Map<number, Cell>();
  let rowPos = pos + 1;
  const rows = node.content ?? [];
  for (const [row, rowNode] of rows.entries()) {
    const line = (grid[row] ??= []);
    let col = 0;
    let cellPos = rowPos + 1;
    for (const cellNode of rowNode.content ?? []) {
      while (line[col]) col++;
      const rowspan = Number(cellNode.attrs?.rowspan ?? 1);
      const colspan = Number(cellNode.attrs?.colspan ?? 1);
      const cell = { pos: cellPos, row, col, rowspan, colspan };
      at.set(cellPos, cell);
      for (let r = row; r < Math.min(row + rowspan, rows.length); r++) {
        const slots = (grid[r] ??= []);
        for (let c = col; c < col + colspan; c++) slots[c] = cell;
      }
      col += colspan;
      cellPos += nodeSize(cellNode);
    }
    rowPos = cellPos + 1;
  }
  return { grid, at };
}

function tableAtSelection(session: RichEditorSession, pos: number) {
  return session.findParentNode("table", pos) as Table | null;
}

function cellPosition(session: RichEditorSession, pos: number, isCellSelection: boolean): number | undefined {
  if (isCellSelection) return pos;
  const cell = session.findParentNode("tableCell", pos) as Table | null;
  const header = session.findParentNode("tableHeader", pos) as Table | null;
  // 粘贴的 HTML 可能有嵌套表格，取最靠近光标的单元格。
  return cell && header ? Math.max(cell.pos, header.pos) : (cell ?? header)?.pos;
}

const INSERT = {
  row: { before: addRowBefore(), after: addRowAfter() },
  column: { before: addColumnBefore(), after: addColumnAfter() },
};

/** 让 nsh 继续处理合并格和表头；执行后只把光标移到确实新建的单元格。 */
export function insertTableCell(session: RichEditorSession, axis: "row" | "column", side: "before" | "after") {
  const { type, anchor = 0, head = anchor } = session.selection;
  const isCellSelection = type === "cell";
  const from = isCellSelection ? anchor : Math.min(anchor, head);
  const table = tableAtSelection(session, from);
  if (!table) return;
  const { at } = cellGrid(table);
  const first = at.get(cellPosition(session, from, isCellSelection) ?? -1);
  const last = isCellSelection ? at.get(head) ?? first : first;
  if (!session.run(INSERT[axis][side]) || !first || !last) return;
  const changed = session.nodeAt(table.pos);
  if (changed?.type !== "table") return;

  const { grid } = cellGrid({ pos: table.pos, node: changed });
  const row = axis === "row"
    ? side === "before" ? Math.min(first.row, last.row) : Math.max(first.row + first.rowspan, last.row + last.rowspan)
    : Math.min(first.row, last.row);
  const column = side === "before" ? Math.min(first.col, last.col) : Math.max(first.col + first.colspan, last.col + last.colspan);
  const target = axis === "row" ? grid[row]?.find((cell) => cell.row === row) : grid[row]?.[column];
  if (target && (axis === "row" || target.col === column)) {
    session.run(chain([setTextSelection(target.pos + 2), scrollIntoView()]));
  }
}
