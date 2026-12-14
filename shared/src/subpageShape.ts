import { T } from "@tldraw/validate";
import { createShapePropsMigrationSequence, type RecordProps, type TLBaseShape } from "@tldraw/tlschema";

/**
 * Sub-canvas portal: a shape that looks like a framed sub-canvas and opens another page of the
 * same room. Same type id and props as the `dg-subpage` shape of the nested-pages prototype for
 * tldraw desktop, so boards made there import unchanged.
 */
export const SUBPAGE_SHAPE = "dg-subpage" as const;

export interface SubpageShapeProps {
  w: number;
  h: number;
  /** Header text. Empty falls back to the target page's name. */
  title: string;
  /** Optional second line under the header. */
  subtitle: string;
  /** Forward pointer: the page this portal opens. Empty or missing page = unlinked. */
  targetPageId: string;
  /** Header and border color (hex). */
  accent: string;
}

export type SubpageShape = TLBaseShape<typeof SUBPAGE_SHAPE, SubpageShapeProps>;

declare module "@tldraw/tlschema" {
  interface TLGlobalShapePropsMap {
    [SUBPAGE_SHAPE]: SubpageShapeProps;
  }
}

export const subpageShapeProps: RecordProps<SubpageShape> = {
  w: T.number,
  h: T.number,
  title: T.string,
  subtitle: T.string,
  targetPageId: T.string,
  accent: T.string,
};

/**
 * Version 0, matching the desktop prototype's persisted schema (`com.tldraw.shape.dg-subpage: 0`).
 * Add steps here, never edit props in place: a prop added without a migration makes every saved
 * room fail validation on connect.
 */
export const subpageShapeMigrations = createShapePropsMigrationSequence({ sequence: [] });

export const subpageShapeSchema = { props: subpageShapeProps, migrations: subpageShapeMigrations };

export const DEFAULT_SUBPAGE_SIZE = { w: 460, h: 340 };
export const DEFAULT_SUBPAGE_ACCENT = "#6d5ae0";

/**
 * Page lineage, stored on the child page as `page.meta.dgNested`. `parentPageId` is the page the
 * portal lives on and is the only field navigation reads; `ownerShapeId` names the portal and is
 * informational. Pages without it are roots.
 */
export interface NestedPageMeta {
  parentPageId: string;
  ownerShapeId?: string;
}
