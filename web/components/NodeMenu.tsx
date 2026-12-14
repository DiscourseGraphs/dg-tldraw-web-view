"use client";

import { useMemo } from "react";
import { TldrawUiMenuGroup, TldrawUiMenuItem, TldrawUiMenuSubmenu, useEditor, useValue } from "tldraw";
import { DISCOURSE_NODE_SHAPE, isDraftNodeId, type DiscourseNodeShape, type GraphNodeType } from "@dg/shared";
import { convertLabelled, convertToNode, createDraftNode, isConvertible, labelledShapes, labelledType } from "@/lib/drafts";
import { canvasNodeTypes } from "@/lib/nodeTypes";
import { useGraph } from "./GraphProvider";
import { useCanvasUi } from "./CanvasUiContext";

/**
 * Right-click items for discourse nodes: make a new node where you clicked, convert the selected
 * sticky, text, labelled shape or image into one, convert every labelled card ("EVD - …") at once,
 * and open a node's card in the side panel.
 */
export function NodeMenuItems() {
  const editor = useEditor();
  const { index } = useGraph();
  const { openNode } = useCanvasUi();
  const types = useMemo(() => canvasNodeTypes(index), [index]);

  const state = useValue(
    "dg-node-menu",
    () => {
      const selected = editor.getSelectedShapes();
      const only = selected.length === 1 ? selected[0] : null;
      const card = only?.type === DISCOURSE_NODE_SHAPE ? (only as DiscourseNodeShape) : null;
      const convertible = only && !card && isConvertible(editor, only) ? only : null;
      // With nothing selected, the labelled cards on this page; otherwise those in the selection.
      const pool = selected.length ? selected : editor.getCurrentPageShapes();
      return {
        nothingSelected: selected.length === 0,
        card,
        convertible,
        labelled: convertible ? labelledType(editor, convertible, types) : null,
        labelledCount: only ? 0 : labelledShapes(editor, pool, types).length,
      };
    },
    [editor, types],
  );

  const convert = (t: GraphNodeType) => {
    if (!state.convertible) return;
    const { nodeId } = convertToNode(editor, state.convertible, t, types);
    openNode(nodeId);
  };
  const convertAll = () => {
    const pool = state.nothingSelected ? editor.getCurrentPageShapes() : editor.getSelectedShapes();
    convertLabelled(editor, pool, types);
  };
  const newNodeHere = (t: GraphNodeType) => {
    const { nodeId } = createDraftNode(editor, t, { at: editor.inputs.currentPagePoint });
    openNode(nodeId);
  };

  const { card, convertible, labelled, labelledCount, nothingSelected } = state;
  if (!card && !convertible && !labelledCount && !nothingSelected) return null;

  return (
    <TldrawUiMenuGroup id="dg-nodes">
      {card && (
        <TldrawUiMenuItem
          id="dg-open-node"
          label={isDraftNodeId(card.props.nodeId) ? "Edit node" : "Open node"}
          onSelect={() => openNode(card.props.nodeId)}
        />
      )}
      {labelled && <TldrawUiMenuItem id="dg-convert-labelled" label={`Convert to ${labelled.type.label}`} onSelect={() => convert(labelled.type)} />}
      {convertible && (
        <TldrawUiMenuSubmenu id="dg-convert" label={labelled ? "Convert to another type" : convertible.type === "image" ? "Make node from image" : "Convert to node"}>
          <TldrawUiMenuGroup id="dg-convert-types">
            {types
              .filter((t) => t.id !== labelled?.type.id)
              .map((t) => (
                <TldrawUiMenuItem key={t.id} id={`dg-convert-${t.id}`} label={t.label} onSelect={() => convert(t)} />
              ))}
          </TldrawUiMenuGroup>
        </TldrawUiMenuSubmenu>
      )}
      {labelledCount > 0 && (
        <TldrawUiMenuItem
          id="dg-convert-all"
          label={nothingSelected ? `Convert labelled cards on this page (${labelledCount})` : `Convert ${labelledCount} labelled ${labelledCount === 1 ? "card" : "cards"} to nodes`}
          onSelect={convertAll}
        />
      )}
      {nothingSelected && (
        <TldrawUiMenuSubmenu id="dg-new-node" label="New node here">
          <TldrawUiMenuGroup id="dg-new-node-types">
            {types.map((t) => (
              <TldrawUiMenuItem key={t.id} id={`dg-new-${t.id}`} label={t.label} onSelect={() => newNodeHere(t)} />
            ))}
          </TldrawUiMenuGroup>
        </TldrawUiMenuSubmenu>
      )}
    </TldrawUiMenuGroup>
  );
}
