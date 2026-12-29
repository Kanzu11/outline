import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { PersonalCollectionId } from "@shared/constants";
import {
  DocumentPermission,
  type NavigationNode,
  NavigationNodeType,
} from "@shared/types";
import useCollectionTrees from "~/hooks/useCollectionTrees";
import { useComputed } from "~/hooks/useComputed";
import useCurrentTeam from "~/hooks/useCurrentTeam";
import useCurrentUser from "~/hooks/useCurrentUser";
import usePolicy from "~/hooks/usePolicy";
import useStores from "~/hooks/useStores";

/** The permissions that allow a document to be used as a destination. */
const editablePermissions = new Set<string>([
  DocumentPermission.ReadWrite,
  DocumentPermission.Admin,
]);

interface DestinationTreeOptions {
  /** Whether documents can be created at the root of the given collection. */
  canCreateInCollection: (collectionId: string) => boolean;
  /** The ids of documents the user can update, and so nest documents under. */
  editableDocumentIds: ReadonlySet<string>;
  /**
   * The ids of collections known to contain an editable document, used to
   * include a collection before its document tree has been loaded.
   */
  editableCollectionIds: ReadonlySet<string>;
  /** The ids of collections whose document tree has been loaded. */
  loadedCollectionIds: ReadonlySet<string>;
}

/**
 * Builds the destination trees for the document pickers. A collection is
 * included when documents can be created at its root, or when it contains a
 * document the user can update. Nodes that cannot be chosen as a destination
 * are kept in the tree, so that valid targets stay reachable, and marked as
 * disabled.
 *
 * @param collectionTrees the root node of each collection tree.
 * @param options the permissions used to decide which nodes are destinations.
 * @returns the root node of each destination collection tree.
 */
export function getDestinationTrees(
  collectionTrees: NavigationNode[],
  options: DestinationTreeOptions
): NavigationNode[] {
  const trees: NavigationNode[] = [];

  for (const tree of collectionTrees) {
    const collectionId = tree.collectionId ?? tree.id;
    const canCreateAtRoot = options.canCreateInCollection(collectionId);
    const { node, hasDestination } = annotateNode(
      tree,
      canCreateAtRoot,
      null,
      options
    );

    // A collection whose tree has not loaded yet has no descendants to check,
    // so a known editable document inside it is enough to include it. The
    // tree is loaded when the collection is expanded or searched.
    const mayContainDestination =
      !options.loadedCollectionIds.has(collectionId) &&
      options.editableCollectionIds.has(collectionId);

    if (hasDestination || mayContainDestination) {
      trees.push(node);
    }
  }

  return trees;
}

/**
 * Copies a node and its descendants, marking each node that cannot be chosen
 * as a destination as disabled. Edit access is inherited, so every descendant
 * of a destination is also a destination.
 *
 * @param node the node to copy.
 * @param inheritedDestination whether an ancestor can be chosen as a destination.
 * @param parent the copied parent node, or null for a collection root.
 * @param options the permissions used to decide which nodes are destinations.
 * @returns the copied node, and whether it or a descendant is a destination.
 */
function annotateNode(
  node: NavigationNode,
  inheritedDestination: boolean,
  parent: NavigationNode | null,
  options: DestinationTreeOptions
): { node: NavigationNode; hasDestination: boolean } {
  // The collection root is only a destination when documents can be created
  // there, which the caller passes as the inherited value.
  const isDestination =
    inheritedDestination ||
    (!!parent && options.editableDocumentIds.has(node.id));

  const annotated: NavigationNode = {
    ...node,
    parent,
    disabled: !isDestination,
    children: [],
  };

  let hasDestination = isDestination;

  annotated.children = (node.children ?? []).map((child) => {
    const result = annotateNode(child, isDestination, annotated, options);
    hasDestination = hasDestination || result.hasDestination;
    return result.node;
  });

  return { node: annotated, hasDestination };
}

/**
 * React hook that returns the collection trees the current user can create
 * documents in, either at the collection root or nested under a document they
 * can update. The personal collection is included before it exists, so that
 * it is created when a document is first placed in it.
 *
 * @returns the root node of each destination collection tree.
 */
export function useDestinationTrees(): NavigationNode[] {
  const stores = useStores();
  const { collections, groupMemberships, userMemberships } = stores;
  const { t } = useTranslation();
  const team = useCurrentTeam();
  const user = useCurrentUser();
  const can = usePolicy(team);
  const collectionTrees = useCollectionTrees();
  const hasPersonal = useComputed(() => !!collections.personal, [collections]);
  const includeNewPersonal = !hasPersonal && !!can.createPersonalCollection;

  // Document memberships are the source of edit access to a subtree of a
  // collection the user cannot otherwise write to. The sidebar only loads the
  // first page of them, so load the rest while the picker is open.
  useEffect(() => {
    void userMemberships.fetchAll.ifNeeded();
    void groupMemberships.fetchAll.ifNeeded();
  }, [groupMemberships, userMemberships]);

  return useComputed(() => {
    const {
      documents,
      groupMemberships: groupMembershipStore,
      groupUsers,
      policies,
      userMemberships: userMembershipStore,
    } = stores;

    const editableDocumentIds = new Set<string>();
    const editableCollectionIds = new Set<string>();

    const addEditableDocument = (
      documentId: string | undefined,
      collectionId: string | null | undefined
    ) => {
      if (!documentId) {
        return;
      }
      editableDocumentIds.add(documentId);

      const knownCollectionId =
        collectionId ?? documents.get(documentId)?.collectionId;
      if (knownCollectionId) {
        editableCollectionIds.add(knownCollectionId);
      }
    };

    for (const membership of userMembershipStore.orderedData) {
      if (
        membership.userId === user.id &&
        editablePermissions.has(membership.permission)
      ) {
        addEditableDocument(
          membership.documentId,
          membership.document?.collectionId
        );
      }
    }

    const groupIds = new Set(
      groupUsers.orderedData
        .filter((groupUser) => groupUser.userId === user.id)
        .map((groupUser) => groupUser.groupId)
    );

    for (const membership of groupMembershipStore.orderedData) {
      if (
        membership.documentId &&
        groupIds.has(membership.groupId) &&
        editablePermissions.has(membership.permission)
      ) {
        addEditableDocument(
          membership.documentId,
          membership.document?.collectionId
        );
      }
    }

    // Policies cover edit access that does not come from a membership the
    // client has loaded, for example on a document that is already open.
    // Only documents have the createChildDocument ability, so collection and
    // team policies cannot enable a collection root by mistake.
    for (const policy of policies.orderedData) {
      if (policy.flattenedAbilities.createChildDocument) {
        addEditableDocument(policy.id, undefined);
      }
    }

    const loadedCollectionIds = new Set(
      collections.orderedData
        .filter((collection) => !!collection.documents)
        .map((collection) => collection.id)
    );

    const trees = getDestinationTrees(collectionTrees, {
      canCreateInCollection: (collectionId) =>
        !!policies.get(collectionId)?.abilities.createDocument,
      editableDocumentIds,
      editableCollectionIds,
      loadedCollectionIds,
    });

    if (includeNewPersonal) {
      trees.push({
        id: PersonalCollectionId,
        title: t("Personal"),
        url: "",
        type: NavigationNodeType.Collection,
        collectionId: PersonalCollectionId,
        depth: 1,
        parent: null,
        children: [],
      });
    }

    return trees;
  }, [stores, collections, collectionTrees, includeNewPersonal, t, user.id]);
}
