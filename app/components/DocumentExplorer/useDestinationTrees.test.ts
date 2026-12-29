import { type NavigationNode, NavigationNodeType } from "@shared/types";
import { getDestinationTrees } from "./useDestinationTrees";

function documentNode(
  id: string,
  children: NavigationNode[] = []
): NavigationNode {
  return {
    id,
    title: id,
    url: `/doc/${id}`,
    type: NavigationNodeType.Document,
    collectionId: "collection",
    depth: 2,
    parent: null,
    children,
  };
}

function collectionTree(children: NavigationNode[]): NavigationNode {
  return {
    id: "collection",
    title: "Collection",
    url: "/collection/collection",
    type: NavigationNodeType.Collection,
    collectionId: "collection",
    depth: 1,
    parent: null,
    children,
  };
}

function buildTrees(
  trees: NavigationNode[],
  options: {
    canCreate?: boolean;
    editableDocumentIds?: string[];
    editableCollectionIds?: string[];
    loaded?: boolean;
  } = {}
) {
  return getDestinationTrees(trees, {
    canCreateInCollection: () => !!options.canCreate,
    editableDocumentIds: new Set(options.editableDocumentIds ?? []),
    editableCollectionIds: new Set(options.editableCollectionIds ?? []),
    loadedCollectionIds: new Set(options.loaded ? ["collection"] : []),
  });
}

describe("getDestinationTrees", () => {
  it("includes a writable collection with every node enabled", () => {
    const trees = buildTrees(
      [collectionTree([documentNode("source"), documentNode("target")])],
      { canCreate: true, loaded: true }
    );

    expect(trees).toHaveLength(1);
    expect(trees[0].disabled).toBe(false);
    expect(trees[0].children.map((node) => node.disabled)).toEqual([
      false,
      false,
    ]);
  });

  it("includes a read-only collection with an editable nested document", () => {
    const trees = buildTrees(
      [
        collectionTree([
          documentNode("source"),
          documentNode("target", [documentNode("nested")]),
        ]),
      ],
      { editableDocumentIds: ["target"], loaded: true }
    );

    expect(trees).toHaveLength(1);

    // The collection root and the read-only sibling cannot be chosen, but
    // they stay visible so the editable document remains reachable.
    expect(trees[0].disabled).toBe(true);
    expect(trees[0].children[0].disabled).toBe(true);
    expect(trees[0].children[1].disabled).toBe(false);

    // Edit access is inherited by descendants of the editable document.
    expect(trees[0].children[1].children[0].disabled).toBe(false);
  });

  it("keeps ancestors of a deeply nested editable document visible", () => {
    const trees = buildTrees(
      [
        collectionTree([
          documentNode("parent", [
            documentNode("child", [documentNode("target")]),
          ]),
        ]),
      ],
      { editableDocumentIds: ["target"], loaded: true }
    );

    expect(trees).toHaveLength(1);
    expect(trees[0].children[0].disabled).toBe(true);
    expect(trees[0].children[0].children[0].disabled).toBe(true);
    expect(trees[0].children[0].children[0].children[0].disabled).toBe(false);
  });

  it("excludes a read-only collection with no editable document", () => {
    const trees = buildTrees(
      [collectionTree([documentNode("source"), documentNode("target")])],
      { loaded: true }
    );

    expect(trees).toHaveLength(0);
  });

  it("includes a read-only collection before its tree has loaded", () => {
    const trees = buildTrees([collectionTree([])], {
      editableCollectionIds: ["collection"],
      loaded: false,
    });

    expect(trees).toHaveLength(1);
    expect(trees[0].disabled).toBe(true);
  });

  it("excludes a loaded collection when the editable document is gone", () => {
    const trees = buildTrees([collectionTree([documentNode("source")])], {
      editableCollectionIds: ["collection"],
      loaded: true,
    });

    expect(trees).toHaveLength(0);
  });

  it("does not mutate the collection trees it is given", () => {
    const tree = collectionTree([documentNode("target")]);
    const trees = buildTrees([tree], {
      editableDocumentIds: ["target"],
      loaded: true,
    });

    expect(tree.disabled).toBeUndefined();
    expect(tree.children[0].disabled).toBeUndefined();
    expect(trees[0]).not.toBe(tree);
    expect(trees[0].children[0].parent).toBe(trees[0]);
  });
});
