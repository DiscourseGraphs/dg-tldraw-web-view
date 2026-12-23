"use client";

import { useMemo } from "react";
import { TldrawUiMenuGroup, TldrawUiMenuItem, TldrawUiMenuSubmenu, useEditor, useToasts, useValue } from "tldraw";
import { DISCOURSE_NODE_SHAPE, isDraftNodeId, type DiscourseNodeShape, type GraphNode, type GraphNodeType } from "@dg/shared";
import {
  convertLabelled,
  convertToListNode,
  convertToNode,
  createDraftNode,
  isConvertible,
  labelledShapes,
  labelledType,
  listNodeFor,
} from "@/lib/drafts";
import { attachImage, cardFigure, detachImage, imageAndCard, setKeyFigureShown } from "@/lib/keyFigure";
import { canvasNodeTypes } from "@/lib/nodeTypes";
import { useGraph } from "./GraphProvider";
import { useCanvasUi } from "./CanvasUiContext";

/**
 * Right-click items for discourse nodes: make a new node where you clicked, convert the selected
 * sticky, text, labelled shape or image into one, convert every labelled card ("EVD - …") at once,
 * and open a node's card in the side panel. A card that stands for a node in the room's node list
 * (its `meta.dgId`) converts to a card of that node rather than a new draft. A card's key figure is
 * shown, hidden and attached here too.
 */
export function NodeMenuItems() {
  const editor = useEditor();
  const { index } = useGraph();
  const { openNode } = useCanvasUi();
  const toasts = useToasts();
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
        figure: card && !card.isLocked ? cardFigure(card, index?.nodesById.get(card.props.nodeId)) : null,
        pair: imageAndCard(selected),
        convertible,
        labelled: convertible ? labelledType(editor, convertible, types) : null,
        listNode: convertible ? listNodeFor(convertible, index) : null,
        labelledCount: only ? 0 : labelledShapes(editor, pool, types).length,
      };
    },
    [editor, types, index],
  );

  const convert = (t: GraphNodeType) => {
    if (!state.convertible) return;
    const { nodeId } = convertToNode(editor, state.convertible, t, types);
    openNode(nodeId);
  };
  const convertToList = (node: GraphNode) => {
    if (!state.convertible || !index) return;
    convertToListNode(editor, state.convertible, node, index, types);
    openNode(node.id);
  };
  const convertAll = () => {
    const pool = state.nothingSelected ? editor.getCurrentPageShapes() : editor.getSelectedShapes();
    const { made, linked } = convertLabelled(editor, pool, types, index);
    if (!made.length) return;
    const drafts = made.length - linked;
    toasts.addToast({
      title: `Converted ${made.length} ${made.length === 1 ? "card" : "cards"}`,
      description: linked
        ? `${linked} matched ${linked === 1 ? "a node" : "nodes"} in the node list by id; ${drafts} ${drafts === 1 ? "is a new draft" : "are new drafts"}.`
        : `${drafts === 1 ? "It is a new draft" : "All are new drafts"}: none matched a node in the node list.`,
      severity: "success",
    });
  };
  const newNodeHere = (t: GraphNodeType) => {
    const { nodeId } = createDraftNode(editor, t, { at: editor.inputs.currentPagePoint });
    openNode(nodeId);
  };

  const { card, figure, pair, convertible, labelled, listNode, labelledCount, nothingSelected } = state;
  if (!card && !pair && !convertible && !labelledCount && !nothingSelected) return null;
  const nodeOf = (c: DiscourseNodeShape) => index?.nodesById.get(c.props.nodeId);

  return (
    <TldrawUiMenuGroup id="dg-nodes">
      {card && (
        <TldrawUiMenuItem
          id="dg-open-node"
          label={isDraftNodeId(card.props.nodeId) ? "Edit node" : "Open node"}
          onSelect={() => openNode(card.props.nodeId)}
        />
      )}
      {card && figure?.available && (
        <TldrawUiMenuItem
          id="dg-toggle-key-figure"
          label={figure.shown ? "Hide key figure" : "Show key figure"}
          onSelect={() => setKeyFigureShown(editor, card, nodeOf(card), !figure.shown)}
        />
      )}
      {card && figure && card.props.assetId && (
        <TldrawUiMenuItem id="dg-detach-key-figure" label="Take image off card" onSelect={() => detachImage(editor, card, nodeOf(card))} />
      )}
      {pair && (
        <TldrawUiMenuItem
          id="dg-attach-key-figure"
          label="Use image as key figure"
          onSelect={() => {
            editor.markHistoryStoppingPoint("use image as key figure");
            attachImage(editor, pair.image, pair.card, nodeOf(pair.card));
          }}
        />
      )}
      {listNode && (
        <TldrawUiMenuItem id="dg-convert-list-node" label={`Convert to ${listNode.id} from the node list`} onSelect={() => convertToList(listNode)} />
      )}
      {labelled && !listNode && (
        <TldrawUiMenuItem id="dg-convert-labelled" label={`Convert to ${labelled.type.label}`} onSelect={() => convert(labelled.type)} />
      )}
      {convertible && (
        <TldrawUiMenuSubmenu
          id="dg-convert"
          label={
            listNode
              ? "Convert to a new draft"
              : labelled
                ? "Convert to another type"
                : convertible.type === "image"
                  ? "Make node from image"
                  : "Convert to node"
          }
        >
          <TldrawUiMenuGroup id="dg-convert-types">
            {types
              .filter((t) => listNode || t.id !== labelled?.type.id)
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
