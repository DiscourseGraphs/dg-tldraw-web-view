import { T } from "@tldraw/validate";
import {
  assetIdValidator,
  createShapePropsMigrationIds,
  createShapePropsMigrationSequence,
  type RecordProps,
  type TLAssetId,
  type TLBaseShape,
} from "@tldraw/tlschema";

/** Shape type id shared by the client (ShapeUtil) and the sync server (schema). */
export const DISCOURSE_NODE_SHAPE = "discourse-node" as const;

/**
 * Nodes made on the canvas (new, or converted from a sticky, text, shape or image) are not in the
 * imported node store. Their id has this prefix and everything about them lives in the shape, so
 * they sync to everyone in the room like any other shape and need no backend.
 */
export const DRAFT_NODE_PREFIX = "draft:";
export const isDraftNodeId = (nodeId: string) => nodeId.startsWith(DRAFT_NODE_PREFIX);

export interface DiscourseNodeShapeProps {
  w: number;
  h: number;
  /** Id of the node in the imported node store (web/public/graph.json), or a `draft:` id. */
  nodeId: string;
  /** Snapshot of the node title at placement time; refreshed from the store when present. A draft's title lives here. */
  title: string;
  /**
   * Free text under the title: what the node actually says, in the author's own words. A draft's
   * body lives here, so it syncs with the room and travels with the board file. Imported nodes keep
   * their text in the node store and leave this empty.
   */
  content: string;
  /** Node type id (e.g. "CLM") and label, snapshotted so the shape renders without the store. */
  nodeType: string;
  typeLabel: string;
  /** CSS color snapshot for the type. */
  color: string;
  /** "Show more": the card grows to fit its full text. */
  expanded: boolean;
  /** EVD cards: the grounding image panel is open. */
  showFigure: boolean;
  /** Which grounding image the panel shows (cycles). */
  figureIndex: number;
  /** EVD cards: the quality-signal grid is open. Shared, like showFigure. */
  showQuality: boolean;
  /**
   * An image shown on the card, as an ordinary tldraw asset (stored by the sync worker, or in the
   * browser in local mode). Set when a node is made from an image on the canvas.
   */
  assetId: TLAssetId | null;
  /**
   * A draft's status (e.g. "candidate" for a Request not yet taken up); "" for none. Nodes from the
   * store show the store's own status instead.
   */
  status: string;
}

export type DiscourseNodeShape = TLBaseShape<typeof DISCOURSE_NODE_SHAPE, DiscourseNodeShapeProps>;

// Register the shape in tldraw's global shape map so it is part of the TLShape union
// (needed for BaseBoxShapeUtil, editor.createShape<…>, and shape.type narrowing).
declare module "@tldraw/tlschema" {
  interface TLGlobalShapePropsMap {
    [DISCOURSE_NODE_SHAPE]: DiscourseNodeShapeProps;
  }
}

export const discourseNodeShapeProps: RecordProps<DiscourseNodeShape> = {
  w: T.number,
  h: T.number,
  nodeId: T.string,
  title: T.string,
  content: T.string,
  nodeType: T.string,
  typeLabel: T.string,
  color: T.string,
  expanded: T.boolean,
  showFigure: T.boolean,
  figureIndex: T.number,
  showQuality: T.boolean,
  assetId: assetIdValidator.nullable(),
  status: T.string,
};

const versions = createShapePropsMigrationIds(DISCOURSE_NODE_SHAPE, {
  AddExpandAndFigure: 1,
  AddShowQuality: 2,
  AddAssetIdAndStatus: 3,
  AddContent: 4,
});

export const discourseNodeShapeMigrations = createShapePropsMigrationSequence({
  sequence: [
    {
      id: versions.AddExpandAndFigure,
      up: (props) => {
        props.expanded = false;
        props.showFigure = false;
        props.figureIndex = 0;
      },
      down: (props) => {
        delete props.expanded;
        delete props.showFigure;
        delete props.figureIndex;
      },
    },
    {
      id: versions.AddShowQuality,
      up: (props) => {
        props.showQuality = false;
      },
      down: (props) => {
        delete props.showQuality;
      },
    },
    {
      id: versions.AddAssetIdAndStatus,
      up: (props) => {
        props.assetId = null;
        props.status = "";
      },
      down: (props) => {
        delete props.assetId;
        delete props.status;
      },
    },
    {
      id: versions.AddContent,
      up: (props) => {
        props.content = "";
      },
      down: (props) => {
        delete props.content;
      },
    },
  ],
});

/** Passed to createTLSchema({ shapes }) on the server and used by the ShapeUtil on the client. */
export const discourseNodeShapeSchema = {
  props: discourseNodeShapeProps,
  migrations: discourseNodeShapeMigrations,
};

export const DEFAULT_NODE_SHAPE_SIZE = { w: 280, h: 120 };

/** Default (collapsed) card size per node type. EVD cards carry long text plus a source strip. */
export function defaultNodeShapeSize(nodeType: string): { w: number; h: number } {
  return nodeType === "EVD" ? { w: 320, h: 192 } : DEFAULT_NODE_SHAPE_SIZE;
}
