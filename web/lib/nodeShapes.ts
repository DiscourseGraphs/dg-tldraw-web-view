import type { Editor } from "tldraw";
import { DISCOURSE_NODE_SHAPE, type DiscourseNodeShape } from "@dg/shared";

/** Every card showing draft `nodeId`, on any page (copies of a card share its node id). */
export function draftShapes(editor: Editor, nodeId: string): DiscourseNodeShape[] {
  const out: DiscourseNodeShape[] = [];
  for (const page of editor.getPages()) {
    for (const id of editor.getPageShapeIds(page.id)) {
      const s = editor.getShape(id);
      if (s?.type === DISCOURSE_NODE_SHAPE && (s as DiscourseNodeShape).props.nodeId === nodeId) out.push(s as DiscourseNodeShape);
    }
  }
  return out;
}
