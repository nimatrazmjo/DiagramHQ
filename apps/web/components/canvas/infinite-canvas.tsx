'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  ReactFlow,
  ReactFlowProvider,
  Background,
  Controls,
  MiniMap,
  Panel,
  useReactFlow,
  applyNodeChanges,
  applyEdgeChanges,
  reconnectEdge,
  type Node,
  type Edge,
  type Connection,
  type NodeChange,
  type EdgeChange,
  type Viewport,
  type OnSelectionChangeParams,
  type SelectionDragHandler,
  type SelectionMode,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import type {
  AlignAxis,
  AlignableNode,
  ArchitectureId,
  CanvasEdge,
  CanvasNode,
  CanvasPosition,
  ConnectionId,
  LayoutEdge,
  LayoutEngineName,
  ObjectId,
  TemplateId,
  VersionId,
} from '@diagramhq/domain';
import {
  alignNodes,
  applyLayout,
  distributeNodes,
  instantiateTemplate,
  listLayoutEngines,
  projectViewModelToCanvas,
  snapToGrid,
} from '@diagramhq/domain';
import {
  useCanvasStore,
  MIN_ZOOM,
  MAX_ZOOM,
  DEFAULT_ZOOM,
} from '../../lib/canvas-store';
import {
  MoveNodeCommand,
  MoveNodesCommand,
  AlignNodesCommand,
  ApplyLayoutCommand,
  CreateNodeCommand,
  DeleteNodeCommand,
  ConnectNodesCommand,
  UpdateNodeMetadataCommand,
  UpdateEdgeDataCommand,
  DeleteEdgeCommand,
  ReverseEdgeCommand,
  DuplicateSelectionCommand,
  PasteSelectionCommand,
  defaultCommandDispatcher,
  type Command,
  type NodeMoveItem,
  type AlignOperation,
} from '../../lib/commands';
import {
  setCanvasClipboard,
  getCanvasClipboard,
} from '../../lib/canvas-clipboard';
import { nodeTypes } from './custom-nodes';
import { calculateDynamicNodeDimensions } from './node-dimension-utils';
import { IcePanelEdge } from './icepanel-edge';
import { AlignmentToolbar } from './alignment-toolbar';
import { LayoutMenu } from './layout-menu';
import { ShapePalette, type ShapeKind } from './shape-palette';
import { TemplatePanel } from './template-panel';
import { CanvasContextMenu, type ContextMenuState } from './context-menu';
import { QuickConnectPopover } from './quick-connect-popover';

const edgeTypes = {
  icepanel: IcePanelEdge,
  default: IcePanelEdge,
  smoothstep: IcePanelEdge,
};

const DEFAULT_EDGE_OPTIONS = { type: 'icepanel' };

export interface InfiniteCanvasProps {
  initialNodes?: CanvasNode[];
  initialEdges?: CanvasEdge[];
  onNodeSelect?: (nodeId: string | null) => void;
  onEdgeSelect?: (edgeId: string | null) => void;
  isSpacePanning?: boolean;
  selectedNodeIds?: string[];
  selectedEdgeIds?: string[];
  isMinimapVisible?: boolean;
  isFullscreen?: boolean;
  isFocusMode?: boolean;
  className?: string;
  viewId?: string;
  onNodeDragStop?: (nodeId: string, position: { x: number; y: number }) => void;
  onNodeResizeStop?: (nodeId: string, dimensions: { width: number; height: number }, position?: { x: number; y: number }) => void;
  onCommandDispatched?: (command: Command) => void;
  persistFn?: (viewId: string, objectId: string, position: { x: number; y: number }) => Promise<void>;
  batchPersistFn?: (viewId: string, positions: Array<{ objectId: string; x: number; y: number }>) => Promise<void>;
  dragStopHandlerRef?: React.MutableRefObject<((event: unknown, node: Node) => void) | null>;
  onDragStopReady?: (handler: (event: unknown, node: Node) => void) => void;
  showPalette?: boolean;
  showTemplatePicker?: boolean;
  onEdgeConnect?: (edge: CanvasEdge) => void;
  onEdgeReconnect?: (oldEdge: CanvasEdge, newConnection: Connection, updatedEdge: CanvasEdge) => void;
  onNodeCreate?: (node: CanvasNode) => void;
  onNodeDelete?: (nodeId: string) => void;
  onNodeRename?: (nodeId: string, newLabel: string, prevLabel: string) => void;
  onNodeMetadataUpdate?: (nodeId: string, data: Record<string, unknown>) => void;
  onEdgeDisconnect?: (edgeId: string) => void;
  onEdgeLabelChange?: (edgeId: string, newLabel: string, prevLabel: string) => void;
  onDrillIn?: (nodeId: string) => void;
  onAddToView?: (nodeId: string) => void;
  allModelObjects?: Array<{ id: string; name: string; kind?: string; domain?: string; icon?: string }>;
}

export interface NodeDragStopHandlerOptions {
  getNodes: () => Node[];
  viewId?: string;
  persistFn?: (viewId: string, objectId: string, position: { x: number; y: number }) => Promise<void>;
  onCommandDispatched?: (command: Command) => void;
  onNodeDragStop?: (nodeId: string, position: { x: number; y: number }) => void;
  onPositionChange?: (nodeId: string, position: { x: number; y: number }) => void;
  dragStartPositions?: Map<string, { x: number; y: number }>;
  snapToGridEnabled?: boolean;
  gridSize?: number;
}

export function createNodeDragStopHandler({
  getNodes,
  viewId,
  persistFn,
  onCommandDispatched,
  onNodeDragStop,
  onPositionChange,
  dragStartPositions,
  snapToGridEnabled = false,
  gridSize,
}: NodeDragStopHandlerOptions): (_event: unknown, node: Node) => Promise<{ x: number; y: number }> {
  return async (_event: unknown, node: Node) => {
    const currentNodes = getNodes();
    const prevNode = currentNodes.find((n) => n.id === node.id);
    const startPos = dragStartPositions?.get(node.id);
    if (dragStartPositions) {
      dragStartPositions.delete(node.id);
    }

    const prevPosition =
      startPos ??
      (prevNode
        ? { x: prevNode.position.x, y: prevNode.position.y }
        : {
            x: Number.isFinite(node.position?.x) ? node.position.x : 0,
            y: Number.isFinite(node.position?.y) ? node.position.y : 0,
          });

    const rawX = Number.isFinite(node.position?.x) ? node.position.x : prevPosition.x;
    const rawY = Number.isFinite(node.position?.y) ? node.position.y : prevPosition.y;

    const newPosition = snapToGridEnabled
      ? snapToGrid({ x: rawX, y: rawY }, gridSize)
      : { x: rawX, y: rawY };

    const command = new MoveNodeCommand({
      viewId,
      objectId: node.id,
      prevPosition,
      newPosition,
      persistFn,
    });

    if (onCommandDispatched) {
      onCommandDispatched(command);
    }
    const result = await defaultCommandDispatcher.dispatch(command);

    if (onNodeDragStop) {
      onNodeDragStop(node.id, newPosition);
    }

    if (onPositionChange) {
      onPositionChange(node.id, newPosition);
    }

    return result;
  };
}

/**
 * Maps a React Flow node to the domain's `AlignableNode` shape. React Flow
 * only reflects auto-measured node size on `node.measured`; the top-level
 * `width`/`height` fields stay undefined unless a node explicitly pins a
 * fixed size, so `measured` must be preferred for align/distribute math.
 */
export function toAlignableNode(node: Node): AlignableNode {
  return {
    id: node.id,
    position: { x: node.position.x, y: node.position.y },
    width: node.measured?.width ?? node.width ?? undefined,
    height: node.measured?.height ?? node.height ?? undefined,
  };
}

/**
 * Snaps a dragged group to the grid as a rigid body: the delta is derived
 * from a single anchor node and applied uniformly to every node, so the
 * relative offsets within the group are preserved (snapping each node's
 * position independently would distort them).
 */
export function snapGroupPositions(
  positions: Array<{ id: string; position: { x: number; y: number } }>,
  gridSize?: number,
): Map<string, { x: number; y: number }> {
  const result = new Map<string, { x: number; y: number }>();
  if (positions.length === 0) return result;

  const anchor = positions[0]!;
  const snappedAnchor = snapToGrid(anchor.position, gridSize);
  const dx = snappedAnchor.x - anchor.position.x;
  const dy = snappedAnchor.y - anchor.position.y;

  for (const { id, position } of positions) {
    result.set(id, { x: position.x + dx, y: position.y + dy });
  }
  return result;
}

/**
 * Computes the fill color for a node on the canvas minimap (F017).
 * Selected nodes are highlighted in vibrant blue, while unselected nodes
 * are tinted by their architectural category (system, app/container, store/database, etc.).
 */
export function getMiniMapNodeColor(node: Node): string {
  if (node.selected) return '#60a5fa';
  const type = (node.type || '').toLowerCase();
  if (type.includes('system')) return '#818cf8';
  if (type.includes('app') || type.includes('container')) return '#38bdf8';
  if (type.includes('store') || type.includes('database')) return '#34d399';
  if (type.includes('component')) return '#fbbf24';
  if (type.includes('person')) return '#f472b6';
  return '#64748b';
}

function toFlowNode(node: CanvasNode): Node {
  const x = Number.isFinite(node.position?.x) ? Number(node.position.x) : 0;
  const y = Number.isFinite(node.position?.y) ? Number(node.position.y) : 0;
  const dynamicDims = calculateDynamicNodeDimensions(node.data, node.type);
  const width =
    node.width != null && Number.isFinite(node.width)
      ? Math.max(node.width, dynamicDims.minWidth)
      : undefined;
  const height =
    node.height != null && Number.isFinite(node.height)
      ? Math.max(node.height, dynamicDims.minHeight)
      : undefined;
  return {
    id: node.id,
    type: node.type,
    position: { x, y },
    data: {
      ...node.data,
      ...(node.parentId ? { parentId: node.parentId } : {}),
    },
    draggable: true,
    ...(width != null ? { width } : {}),
    ...(height != null ? { height } : {}),
    ...(node.selected != null ? { selected: node.selected } : {}),
    style: {
      ...(node.style || {}),
      minWidth: `${dynamicDims.minWidth}px`,
      minHeight: `${dynamicDims.minHeight}px`,
      ...(width != null ? { width: `${width}px` } : {}),
      ...(height != null ? { height: `${height}px` } : {}),
    },
  };
}

function toFlowEdge(edge: CanvasEdge): Edge {
  return {
    id: edge.id,
    source: edge.source,
    target: edge.target,
    sourceHandle: edge.sourceHandle ?? (edge.data?.sourceHandle as string | undefined),
    targetHandle: edge.targetHandle ?? (edge.data?.targetHandle as string | undefined),
    type: edge.type && edge.type !== 'default' && edge.type !== 'smoothstep' ? edge.type : 'icepanel',
    label: edge.label,
    animated: edge.animated,
    selected: edge.selected,
    data: edge.data,
  };
}

function isTextInput(el: Element | null): boolean {
  if (!el) return false;
  const tag = el.tagName.toLowerCase();
  return (
    tag === 'input' ||
    tag === 'textarea' ||
    tag === 'select' ||
    (el as HTMLElement).isContentEditable
  );
}

function InfiniteCanvasContent({
  initialNodes = [],
  initialEdges = [],
  onNodeSelect,
  onEdgeSelect,
  isSpacePanning: propIsSpacePanning,
  selectedNodeIds: propSelectedNodeIds,
  selectedEdgeIds: propSelectedEdgeIds,
  isMinimapVisible: propIsMinimapVisible,
  isFullscreen: propIsFullscreen,
  isFocusMode: propIsFocusMode,
  className = '',
  viewId,
  onNodeDragStop,
  onNodeResizeStop,
  onCommandDispatched,
  persistFn,
  batchPersistFn,
  dragStopHandlerRef,
  onDragStopReady,
  showPalette = true,
  showTemplatePicker = true,
  onEdgeConnect,
  onEdgeReconnect,
  onNodeCreate,
  onNodeDelete,
  onNodeRename,
  onNodeMetadataUpdate,
  onEdgeDisconnect,
  onEdgeLabelChange,
  onDrillIn,
  onAddToView,
  allModelObjects,
}: InfiniteCanvasProps): JSX.Element {
  const [nodes, setNodes] = useState<Node[]>(() => initialNodes.map(toFlowNode));
  const [edges, setEdges] = useState<Edge[]>(() => initialEdges.map(toFlowEdge));
  const [editingNodeId, setEditingNodeId] = useState<string | null>(null);
  const [editingEdgeId, setEditingEdgeId] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [clipboardNode, setClipboardNode] = useState<Node | null>(null);
  const storeIsSpacePanning = useCanvasStore((s) => s.isSpacePanning);
  const isSpacePanning = propIsSpacePanning ?? storeIsSpacePanning;
  const storeSelectedNodeIds = useCanvasStore((s) => s.selectedNodeIds);
  const storeSelectedEdgeIds = useCanvasStore((s) => s.selectedEdgeIds);
  const isBoxSelectMode = useCanvasStore((s) => s.isBoxSelectMode);
  const isSnapToGridEnabled = useCanvasStore((s) => s.isSnapToGridEnabled);
  const storeIsMinimapVisible = useCanvasStore((s) => s.isMinimapVisible);
  const isMinimapVisible = propIsMinimapVisible ?? storeIsMinimapVisible;
  const storeIsFullscreen = useCanvasStore((s) => s.isFullscreen);
  const isFullscreen = propIsFullscreen ?? storeIsFullscreen;
  const storeIsFocusMode = useCanvasStore((s) => s.isFocusMode);
  const isFocusMode = propIsFocusMode ?? storeIsFocusMode;
  // The parent only tracks the primary node. Keep the full multi-selection from
  // the store while it still contains that node; otherwise the parent wins.
  const primaryNodeId = propSelectedNodeIds?.length === 1 ? propSelectedNodeIds[0] : undefined;
  const isMultiSelection =
    primaryNodeId !== undefined &&
    storeSelectedNodeIds.length > 1 &&
    storeSelectedNodeIds.includes(primaryNodeId);
  const selectedNodeIds = isMultiSelection
    ? storeSelectedNodeIds
    : (propSelectedNodeIds ?? storeSelectedNodeIds);
  const selectedNodeIdsRef = React.useRef(selectedNodeIds);
  selectedNodeIdsRef.current = selectedNodeIds;
  const selectedEdgeIds = propSelectedEdgeIds ?? storeSelectedEdgeIds;
  const totalSelected = selectedNodeIds.length + selectedEdgeIds.length;
  const currentZoom = useCanvasStore((s) => s.viewport.zoom);
  const reactFlow = useReactFlow();

  const onNodeSelectRef = React.useRef(onNodeSelect);
  onNodeSelectRef.current = onNodeSelect;
  const onEdgeSelectRef = React.useRef(onEdgeSelect);
  onEdgeSelectRef.current = onEdgeSelect;
  const propSelectedNodeIdsRef = React.useRef(propSelectedNodeIds);
  propSelectedNodeIdsRef.current = propSelectedNodeIds;
  const propSelectedEdgeIdsRef = React.useRef(propSelectedEdgeIds);
  propSelectedEdgeIdsRef.current = propSelectedEdgeIds;

  const prevInitialPositionsRef = React.useRef<Map<string, { x: number; y: number }>>(
    new Map(initialNodes.map((n) => [n.id, { x: n.position.x, y: n.position.y }])),
  );

  const containerRef = React.useRef<HTMLDivElement>(null);
  const mouseCanvasPosRef = React.useRef<{ x: number; y: number } | null>(null);
  const isAltDragRef = React.useRef<boolean>(false);

  const connectStartRef = React.useRef<{
    nodeId: string | null;
    handleId: string | null;
    handleType: string | null;
  } | null>(null);
  const connectionMadeRef = React.useRef(false);

  const [quickConnectPopover, setQuickConnectPopover] = useState<{
    isOpen: boolean;
    sourceNodeId: string;
    sourceHandleId?: string | null;
    screenPosition: { x: number; y: number };
    flowPosition: { x: number; y: number };
  } | null>(null);

  const availableExistingObjects = React.useMemo(() => {
    if (allModelObjects && allModelObjects.length > 0) {
      return allModelObjects.map((m) => ({
        id: m.id,
        name: m.name,
        kind: m.kind,
        domain: m.domain,
        icon: m.icon,
      }));
    }
    return nodes.map((n) => ({
      id: n.id,
      name: String(n.data?.label || n.data?.name || n.id),
      kind: (n.data?.kind as string) || n.type,
      domain: (n.data?.domain as string) || undefined,
      icon: (n.data?.icon as string) || undefined,
    }));
  }, [allModelObjects, nodes]);

  const handleToggleFullscreen = useCallback(() => {
    if (typeof document === 'undefined') return;
    if (!document.fullscreenElement) {
      void containerRef.current?.requestFullscreen?.().catch((err: unknown) => {
        console.warn('Fullscreen request failed:', err);
      });
      useCanvasStore.getState().setIsFullscreen(true);
    } else {
      void document.exitFullscreen?.().catch((err: unknown) => {
        console.warn('Exit fullscreen failed:', err);
      });
      useCanvasStore.getState().setIsFullscreen(false);
    }
  }, []);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const handleFullscreenChange = () => {
      useCanvasStore.getState().setIsFullscreen(!!document.fullscreenElement);
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => {
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
    };
  }, []);

  const handleNodeDoubleClick = useCallback(
    (event: React.MouseEvent, node: Node) => {
      // If double-click is directly on the node title/label, prioritize inline rename (Phase H)
      const targetEl = event.target as HTMLElement | null;
      if (targetEl && targetEl.closest('[data-testid="node-label"]')) {
        setEditingNodeId(node.id);
        return;
      }

      // If drill-down handler is provided and node can be drilled into, descend (F142)
      const isSystem =
        node.type === 'system' ||
        node.data?.kind === 'system' ||
        node.data?.c4Level === 1 ||
        node.data?.canDrillDown === true;
      const isDrillableContainer =
        (node.type === 'app' || node.data?.kind === 'application' || node.data?.c4Level === 2) &&
        (node.data?.canDrillToComponents === true || node.data?.canDrillDown === true);

      if (onDrillIn && (isSystem || isDrillableContainer)) {
        onDrillIn(node.id);
        return;
      }
      setEditingNodeId(node.id);
    },
    [onDrillIn],
  );

  // Node drill buttons announce themselves through window events
  useEffect(() => {
    if (!onDrillIn) return;
    const onSystemDrill = (e: Event) => onDrillIn((e as CustomEvent).detail.systemId);
    const onApplicationDrill = (e: Event) => onDrillIn((e as CustomEvent).detail.applicationId);
    window.addEventListener('system:drill-down', onSystemDrill);
    window.addEventListener('application:drill-down', onApplicationDrill);
    return () => {
      window.removeEventListener('system:drill-down', onSystemDrill);
      window.removeEventListener('application:drill-down', onApplicationDrill);
    };
  }, [onDrillIn]);

  const handleEdgeDoubleClick = useCallback((_event: React.MouseEvent, edge: Edge) => {
    setEditingEdgeId(edge.id);
  }, []);

  const handleCommitNodeRename = useCallback(
    async (nodeId: string, newLabel: string, prevLabel: string) => {
      setEditingNodeId(null);
      if (!newLabel || newLabel === prevLabel) return;

      const cmd = new UpdateNodeMetadataCommand({
        nodeId,
        prevData: { label: prevLabel, name: prevLabel },
        newData: { label: newLabel, name: newLabel },
        viewId,
        persistFn: persistFn
          ? async (vId, nId, data) => {
              if (typeof data.x === 'number' && typeof data.y === 'number') {
                await persistFn(vId, nId, { x: data.x, y: data.y });
              }
            }
          : undefined,
      });

      if (onCommandDispatched) {
        onCommandDispatched(cmd);
      }
      await defaultCommandDispatcher.dispatch(cmd);
      cmd.applyCanvasUpdate(setNodes, setEdges, 'execute');

      if (onNodeRename) {
        onNodeRename(nodeId, newLabel, prevLabel);
      }
    },
    [viewId, persistFn, onCommandDispatched, onNodeRename],
  );

  const handleCommitEdgeLabel = useCallback(
    async (edgeId: string, newLabel: string, prevLabel: string) => {
      setEditingEdgeId(null);
      if (newLabel === prevLabel) return;

      const currentEdge = edges.find((e) => e.id === edgeId);
      const prevData = { ...(currentEdge?.data || {}) };
      const newData = { ...prevData, description: newLabel, label: newLabel };

      const cmd = new UpdateEdgeDataCommand({
        edgeId,
        prevData,
        newData,
        prevLabel,
        newLabel,
      });

      if (onCommandDispatched) {
        onCommandDispatched(cmd);
      }
      await defaultCommandDispatcher.dispatch(cmd);
      cmd.applyCanvasUpdate(setNodes, setEdges, 'execute');

      if (onEdgeLabelChange) {
        onEdgeLabelChange(edgeId, newLabel, prevLabel);
      }
    },
    [edges, onCommandDispatched, onEdgeLabelChange],
  );

  const nodesRef = React.useRef(nodes);
  nodesRef.current = nodes;
  const edgesRef = React.useRef(edges);
  edgesRef.current = edges;

  const handleQuickConnectSelectNew = useCallback(
    (kind: 'system' | 'actor' | 'group', customLabel?: string) => {
      if (!quickConnectPopover) return;
      const { sourceNodeId, sourceHandleId, flowPosition } = quickConnectPopover;
      setQuickConnectPopover(null);

      const sourceNode = nodesRef.current.find((n) => n.id === sourceNodeId);
      if (!sourceNode) return;

      const nodeType = kind === 'actor' ? 'person' : kind;
      const defaultLabels: Record<string, string> = {
        system: 'System',
        actor: 'Actor',
        group: 'Group',
      };
      const resolvedLabel = customLabel?.trim() || defaultLabels[kind] || 'System';

      const newId = `${nodeType}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      const newCanvasNode: CanvasNode = {
        id: newId,
        type: nodeType,
        position: { x: Math.round(flowPosition.x), y: Math.round(flowPosition.y) },
        data: {
          label: resolvedLabel,
          name: resolvedLabel,
          kind: nodeType,
          description: '',
          status: 'active',
          c4Level: 1,
        },
      };

      const resolvedSourceHandle = (sourceHandleId || 'right-source').replace('-target', '-source');
      const resolvedTargetHandle = 'left-target';

      const newEdgeId = `edge-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      const newCanvasEdge: CanvasEdge = {
        id: newEdgeId,
        source: sourceNode.id,
        target: newId,
        sourceHandle: resolvedSourceHandle,
        targetHandle: resolvedTargetHandle,
        type: 'icepanel',
        label: 'Sends data to',
        data: {
          sourceHandle: resolvedSourceHandle,
          targetHandle: resolvedTargetHandle,
          routing: 'manual',
          label: 'Sends data to',
        },
      };

      const createNodeCmd = new CreateNodeCommand({
        viewId,
        node: newCanvasNode,
      });
      const connectCmd = new ConnectNodesCommand({
        viewId,
        edge: newCanvasEdge,
      });

      if (onCommandDispatched) {
        onCommandDispatched(createNodeCmd);
        onCommandDispatched(connectCmd);
      }
      void defaultCommandDispatcher.dispatch(createNodeCmd);
      void defaultCommandDispatcher.dispatch(connectCmd);

      const flowNode: Node = {
        ...toFlowNode(newCanvasNode),
        selected: false,
      };
      const flowEdge: Edge = {
        id: newEdgeId,
        source: sourceNode.id,
        target: newId,
        sourceHandle: resolvedSourceHandle,
        targetHandle: resolvedTargetHandle,
        type: 'icepanel',
        label: 'Sends data to',
        selected: true,
        data: newCanvasEdge.data,
      };

      setNodes((nds) => [...nds.map((n) => ({ ...n, selected: false })), flowNode]);
      setEdges((eds) => [...eds.map((e) => ({ ...e, selected: false })), flowEdge]);

      useCanvasStore.getState().setSelectedEdges([newEdgeId]);
      useCanvasStore.getState().setSelectedNodes([]);

      if (onNodeCreate) {
        onNodeCreate(newCanvasNode);
      }
      if (onEdgeConnect) {
        onEdgeConnect(newCanvasEdge);
      }

      if (onEdgeSelect) {
        onEdgeSelect(newEdgeId);
      }
      if (onNodeSelect) {
        onNodeSelect(null);
      }
    },
    [quickConnectPopover, viewId, onCommandDispatched, onNodeCreate, onEdgeConnect, onEdgeSelect, onNodeSelect],
  );

  const handleQuickConnectSelectExisting = useCallback(
    (objectId: string) => {
      if (!quickConnectPopover) return;
      const { sourceNodeId, sourceHandleId, flowPosition } = quickConnectPopover;
      setQuickConnectPopover(null);

      const sourceNode = nodesRef.current.find((n) => n.id === sourceNodeId);
      if (!sourceNode) return;

      const existingOnCanvas = nodesRef.current.find((n) => n.id === objectId);
      const targetId = objectId;

      if (!existingOnCanvas && allModelObjects) {
        const modelObj = allModelObjects.find((m) => m.id === objectId);
        if (modelObj) {
          const kind = modelObj.kind || 'system';
          const nodeType = kind === 'actor' ? 'person' : kind;
          const newCanvasNode: CanvasNode = {
            id: modelObj.id,
            type: nodeType,
            position: { x: Math.round(flowPosition.x), y: Math.round(flowPosition.y) },
            data: {
              label: modelObj.name,
              name: modelObj.name,
              kind: nodeType,
              description: (modelObj as { description?: string })?.description || '',
              status: 'active',
              domain: modelObj.domain,
            },
          };
          const createNodeCmd = new CreateNodeCommand({ viewId, node: newCanvasNode });
          if (onCommandDispatched) onCommandDispatched(createNodeCmd);
          void defaultCommandDispatcher.dispatch(createNodeCmd);
          setNodes((nds) => [...nds, toFlowNode(newCanvasNode)]);
          if (onNodeCreate) onNodeCreate(newCanvasNode);
        }
      }

      const resolvedSourceHandle = (sourceHandleId || 'right-source').replace('-target', '-source');
      const resolvedTargetHandle = 'left-target';

      const newEdgeId = `edge-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      const newCanvasEdge: CanvasEdge = {
        id: newEdgeId,
        source: sourceNode.id,
        target: targetId,
        sourceHandle: resolvedSourceHandle,
        targetHandle: resolvedTargetHandle,
        type: 'icepanel',
        label: 'Sends data to',
        data: {
          sourceHandle: resolvedSourceHandle,
          targetHandle: resolvedTargetHandle,
          routing: 'manual',
          label: 'Sends data to',
        },
      };

      const connectCmd = new ConnectNodesCommand({ viewId, edge: newCanvasEdge });
      if (onCommandDispatched) onCommandDispatched(connectCmd);
      void defaultCommandDispatcher.dispatch(connectCmd);

      const flowEdge: Edge = {
        id: newEdgeId,
        source: sourceNode.id,
        target: targetId,
        sourceHandle: sourceHandleId || 'right-source',
        targetHandle: 'left-target',
        type: 'icepanel',
        label: 'Sends data to',
        selected: true,
        data: newCanvasEdge.data,
      };

      setNodes((nds) => nds.map((n) => ({ ...n, selected: false })));
      setEdges((eds) => [...eds.map((e) => ({ ...e, selected: false })), flowEdge]);

      useCanvasStore.getState().setSelectedEdges([newEdgeId]);
      useCanvasStore.getState().setSelectedNodes([]);

      if (onEdgeConnect) onEdgeConnect(newCanvasEdge);
      if (onEdgeSelect) onEdgeSelect(newEdgeId);
      if (onNodeSelect) onNodeSelect(null);
    },
    [quickConnectPopover, allModelObjects, viewId, onCommandDispatched, onNodeCreate, onEdgeConnect, onEdgeSelect, onNodeSelect],
  );

  const handleQuickConnectInsert = useCallback(
    (sourceNodeId: string, direction: 'right' | 'bottom' | 'top' | 'left' = 'right') => {
      const sourceNode = nodesRef.current.find((n) => n.id === sourceNodeId);
      if (!sourceNode) return;

      const sourceData = (sourceNode.data ?? {}) as Record<string, unknown>;
      const nodeType = sourceNode.type || 'system';
      const dynamicDims = calculateDynamicNodeDimensions(sourceData, nodeType);
      const sourceWidth =
        typeof sourceNode.width === 'number' && Number.isFinite(sourceNode.width)
          ? sourceNode.width
          : dynamicDims.minWidth;
      const sourceHeight =
        typeof sourceNode.height === 'number' && Number.isFinite(sourceNode.height)
          ? sourceNode.height
          : dynamicDims.minHeight;

      const gap = 120;
      let newX = sourceNode.position.x + sourceWidth + gap;
      let newY = sourceNode.position.y;
      let handleId: string | null = 'right-source';

      if (direction === 'bottom') {
        newX = sourceNode.position.x;
        newY = sourceNode.position.y + sourceHeight + gap;
        handleId = 'bottom-source';
      } else if (direction === 'left') {
        newX = sourceNode.position.x - sourceWidth - gap;
        newY = sourceNode.position.y;
        handleId = 'left-source';
      } else if (direction === 'top') {
        newX = sourceNode.position.x;
        newY = sourceNode.position.y - sourceHeight - gap;
        handleId = 'top-source';
      }

      let screenPos = { x: 500, y: 300 };
      try {
        screenPos = reactFlow.flowToScreenPosition({ x: newX, y: newY });
      } catch {
        // Fallback
      }

      setQuickConnectPopover({
        isOpen: true,
        sourceNodeId,
        sourceHandleId: handleId,
        screenPosition: screenPos,
        flowPosition: { x: newX, y: newY },
      });
    },
    [reactFlow],
  );

  useEffect(() => {
    const onNodeRenameEvent = (e: Event) => {
      const detail = (e as CustomEvent<{ nodeId: string; newLabel: string; prevLabel: string }>).detail;
      if (detail) {
        void handleCommitNodeRename(detail.nodeId, detail.newLabel, detail.prevLabel);
      }
    };

    const onEdgeLabelChangeEvent = (e: Event) => {
      const detail = (e as CustomEvent<{ edgeId: string; newLabel: string; prevLabel: string }>).detail;
      if (detail) {
        void handleCommitEdgeLabel(detail.edgeId, detail.newLabel, detail.prevLabel);
      }
    };

    const onQuickInsertEvent = (e: Event) => {
      const detail = (e as CustomEvent<{ sourceNodeId: string; direction?: 'right' | 'bottom' | 'top' | 'left' }>).detail;
      if (detail?.sourceNodeId) {
        handleQuickConnectInsert(detail.sourceNodeId, detail.direction);
      }
    };

    const onSelectEdgeEvent = (e: Event) => {
      const detail = (e as CustomEvent<{ edgeId: string }>).detail;
      if (detail?.edgeId) {
        useCanvasStore.getState().setSelectedEdges([detail.edgeId]);
        useCanvasStore.getState().setSelectedNodes([]);
        if (onEdgeSelect) onEdgeSelect(detail.edgeId);
        if (onNodeSelect) onNodeSelect(null);
      }
    };

    window.addEventListener('canvas:node-rename', onNodeRenameEvent);
    window.addEventListener('canvas:edge-label-change', onEdgeLabelChangeEvent);
    window.addEventListener('canvas:quick-connect-insert', onQuickInsertEvent);
    window.addEventListener('canvas:select-edge', onSelectEdgeEvent);
    return () => {
      window.removeEventListener('canvas:node-rename', onNodeRenameEvent);
      window.removeEventListener('canvas:edge-label-change', onEdgeLabelChangeEvent);
      window.removeEventListener('canvas:quick-connect-insert', onQuickInsertEvent);
      window.removeEventListener('canvas:select-edge', onSelectEdgeEvent);
    };
  }, [handleCommitNodeRename, handleCommitEdgeLabel, handleQuickConnectInsert, onEdgeSelect, onNodeSelect]);

  const handleCommitNodeRenameRef = React.useRef(handleCommitNodeRename);
  handleCommitNodeRenameRef.current = handleCommitNodeRename;

  const handleCommitEdgeLabelRef = React.useRef(handleCommitEdgeLabel);
  handleCommitEdgeLabelRef.current = handleCommitEdgeLabel;

  // In Focus Mode (F017), unselected nodes and unconnected edges are visually dimmed
  // so the user can isolate the selected architecture component or sub-graph.
  const displayedNodes = React.useMemo(() => {
    const selectedSet = new Set(selectedNodeIds);
    return nodes.map((n) => {
      const isSelected = selectedSet.has(n.id);
      const isEditing = editingNodeId === n.id;
      const dynamicDims = calculateDynamicNodeDimensions(n.data, n.type);
      const width =
        n.width != null && Number.isFinite(n.width)
          ? Math.max(n.width, dynamicDims.minWidth)
          : undefined;
      const height =
        n.height != null && Number.isFinite(n.height)
          ? Math.max(n.height, dynamicDims.minHeight)
          : undefined;

      const baseNode =
        isFocusMode && selectedNodeIds.length > 0
          ? {
              ...n,
              ...(width != null ? { width } : {}),
              ...(height != null ? { height } : {}),
              style: {
                ...n.style,
                minWidth: `${dynamicDims.minWidth}px`,
                minHeight: `${dynamicDims.minHeight}px`,
                opacity: isSelected ? 1 : 0.15,
                filter: isSelected ? 'none' : 'grayscale(100%)',
                transition: 'opacity 0.2s ease, filter 0.2s ease',
              },
            }
          : {
              ...n,
              ...(width != null ? { width } : {}),
              ...(height != null ? { height } : {}),
              style: {
                ...n.style,
                minWidth: `${dynamicDims.minWidth}px`,
                minHeight: `${dynamicDims.minHeight}px`,
              },
            };

      return {
        ...baseNode,
        selected: isSelected,
        data: {
          ...baseNode.data,
          isEditing,
          onStartEdit: () => setEditingNodeId(n.id),
          onRename: (newLabel: string) =>
            handleCommitNodeRenameRef.current(n.id, newLabel, String(n.data?.label || '')),
        },
      };
    });
  }, [nodes, isFocusMode, selectedNodeIds, editingNodeId]);

  const displayedEdges = React.useMemo(() => {
    const selectedNodeSet = new Set(selectedNodeIds);
    const selectedEdgeSet = new Set(selectedEdgeIds);
    return edges.map((e) => {
      const isConnected = selectedNodeSet.has(e.source) || selectedNodeSet.has(e.target);
      const isSelected = selectedEdgeSet.has(e.id);
      const isEditing = editingEdgeId === e.id;
      const baseEdge =
        isFocusMode && selectedNodeIds.length > 0
          ? {
              ...e,
              selected: isSelected,
              style: {
                ...e.style,
                opacity: isConnected ? 1 : 0.08,
                transition: 'opacity 0.2s ease',
              },
            }
          : {
              ...e,
              selected: isSelected,
            };

      return {
        ...baseEdge,
        data: {
          ...baseEdge.data,
          isEditing,
          onStartEdit: () => setEditingEdgeId(e.id),
          onCancelEdit: () => setEditingEdgeId(null),
          onLabelChange: (newLabel: string) =>
            handleCommitEdgeLabelRef.current(
              e.id,
              newLabel,
              String(e.data?.description || e.label || ''),
            ),
        },
      };
    });
  }, [edges, isFocusMode, selectedNodeIds, selectedEdgeIds, editingEdgeId]);

  const dragStartPositions = React.useRef<Map<string, { x: number; y: number }>>(new Map());

  const handleNodeDragStart = useCallback((event: unknown, node: Node) => {
    const isAlt = Boolean((event as React.MouseEvent)?.altKey);
    isAltDragRef.current = isAlt;
    const currentInState = nodesRef.current.find((n) => n.id === node.id);
    dragStartPositions.current.set(node.id, {
      x: currentInState ? currentInState.position.x : node.position.x,
      y: currentInState ? currentInState.position.y : node.position.y,
    });
  }, []);

  const handleNodeDragStop = useCallback((event: unknown, node: Node) => {
    const isAlt = isAltDragRef.current || Boolean((event as React.MouseEvent)?.altKey);
    isAltDragRef.current = false;

    const startPos = dragStartPositions.current.get(node.id);
    dragStartPositions.current.delete(node.id);

    if (isAlt && startPos) {
      // Revert original node to startPos
      setNodes((nds) =>
        nds.map((n) => (n.id === node.id ? { ...n, position: { ...startPos } } : n)),
      );

      const kind =
        ((node.data?.kind as ShapeKind) ||
        (node.type as ShapeKind) ||
        'application');
      const label = String(node.data?.label || 'Object');
      const newId = `${kind}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

      const canvasNode: CanvasNode = {
        id: newId,
        type: node.type ?? (kind === 'database' ? 'database' : kind),
        position: {
          x: Math.round(node.position.x),
          y: Math.round(node.position.y),
        },
        data: {
          ...node.data,
          label: `${label} (Copy)`,
        },
      };

      const command = new CreateNodeCommand({
        viewId,
        node: canvasNode,
      });

      if (onCommandDispatched) {
        onCommandDispatched(command);
      }
      void defaultCommandDispatcher.dispatch(command);

      const flowNode = toFlowNode(canvasNode);
      setNodes((nds) => [...nds, flowNode]);
      useCanvasStore.getState().setSelectedNodes([newId]);
      if (onNodeSelect) {
        onNodeSelect(newId);
      }
      if (onNodeCreate) {
        onNodeCreate(canvasNode);
      }
      return;
    }

    const handler = createNodeDragStopHandler({
      getNodes: () => nodesRef.current,
      viewId,
      persistFn,
      onCommandDispatched,
      onNodeDragStop,
      onPositionChange: (nodeId, newPosition) => {
        setNodes((nds) =>
          nds.map((n) => (n.id === nodeId ? { ...n, position: newPosition } : n))
        );
      },
      dragStartPositions: dragStartPositions.current,
      snapToGridEnabled: isSnapToGridEnabled,
    });
    return handler(event, node);
  }, [viewId, persistFn, onCommandDispatched, onNodeDragStop, isSnapToGridEnabled, onNodeSelect, onNodeCreate]);

  /** Group drag stop: fired when a multi-selection is dragged and released. */
  const handleSelectionDragStop: SelectionDragHandler = useCallback(
    (event, draggedNodes) => {
      if (draggedNodes.length === 0) return;
      const isAlt = isAltDragRef.current || Boolean((event as React.MouseEvent)?.altKey);
      isAltDragRef.current = false;

      if (isAlt) {
        // Revert original nodes to start positions
        setNodes((nds) =>
          nds.map((n) => {
            const startPos = dragStartPositions.current.get(n.id);
            return startPos ? { ...n, position: { ...startPos } } : n;
          }),
        );

        const idMap = new Map<string, string>();
        const newCanvasNodes: CanvasNode[] = draggedNodes.map((n) => {
          const kind =
            ((n.data?.kind as ShapeKind) ||
            (n.type as ShapeKind) ||
            'application');
          const label = String(n.data?.label || 'Object');
          const newId = `${kind}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
          idMap.set(n.id, newId);

          return {
            id: newId,
            type: n.type ?? (kind === 'database' ? 'database' : kind),
            position: {
              x: Math.round(n.position.x),
              y: Math.round(n.position.y),
            },
            data: {
              ...n.data,
              label: `${label} (Copy)`,
            },
          };
        });

        const draggedIdSet = new Set(draggedNodes.map((n) => n.id));
        const internalEdges = edgesRef.current.filter(
          (e) => draggedIdSet.has(e.source) && draggedIdSet.has(e.target),
        );

        const newCanvasEdges: CanvasEdge[] = internalEdges
          .filter((e) => idMap.has(e.source) && idMap.has(e.target))
          .map((e) => ({
            id: `edge-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
            source: idMap.get(e.source)!,
            target: idMap.get(e.target)!,
            type: e.type ?? 'icepanel',
            label: typeof e.label === 'string' ? e.label : undefined,
            animated: e.animated,
            data: e.data as Record<string, unknown>,
          }));

        const command = new DuplicateSelectionCommand({
          viewId,
          nodes: newCanvasNodes,
          edges: newCanvasEdges,
        });

        if (onCommandDispatched) {
          onCommandDispatched(command);
        }
        void defaultCommandDispatcher.dispatch(command);

        const newFlowNodes = newCanvasNodes.map(toFlowNode);
        const newFlowEdges: Edge[] = newCanvasEdges.map((e) => ({
          id: e.id,
          source: e.source,
          target: e.target,
          type: e.type ?? 'icepanel',
          label: e.label,
          animated: e.animated,
          data: e.data,
        }));

        setNodes((nds) => [...nds, ...newFlowNodes]);
        setEdges((eds) => [...eds, ...newFlowEdges]);

        const newNodeIds = newCanvasNodes.map((n) => n.id);
        useCanvasStore.getState().setSelectedNodes(newNodeIds);
        useCanvasStore.getState().setSelectedEdges(newCanvasEdges.map((e) => e.id));
        if (onNodeSelect && newNodeIds.length > 0) {
          onNodeSelect(newNodeIds[0] ?? null);
        }
        if (onNodeCreate) {
          for (const n of newCanvasNodes) {
            onNodeCreate(n);
          }
        }
        return;
      }

      const snappedById = isSnapToGridEnabled
        ? snapGroupPositions(
            draggedNodes.map((n) => ({ id: n.id, position: { x: n.position.x, y: n.position.y } })),
          )
        : null;

      const moves: NodeMoveItem[] = draggedNodes.map((draggedNode) => {
        const startPos = dragStartPositions.current.get(draggedNode.id);
        dragStartPositions.current.delete(draggedNode.id);
        const prevPosition = startPos ?? { x: draggedNode.position.x, y: draggedNode.position.y };
        const rawPosition = { x: draggedNode.position.x, y: draggedNode.position.y };
        const newPosition = snappedById?.get(draggedNode.id) ?? rawPosition;
        return {
          objectId: draggedNode.id,
          prevPosition,
          newPosition,
        };
      });

      const command = new MoveNodesCommand({
        viewId,
        moves,
        persistFn: batchPersistFn,
      });

      if (onCommandDispatched) {
        onCommandDispatched(command);
      }

      // Sync local node positions after group move
      setNodes((nds) =>
        nds.map((n) => {
          const move = moves.find((m) => m.objectId === n.id);
          return move ? { ...n, position: move.newPosition } : n;
        }),
      );

      if (onNodeDragStop) {
        for (const move of moves) {
          onNodeDragStop(move.objectId, move.newPosition);
        }
      }

      // Revert the optimistic update if persistence fails, so the canvas
      // never shows positions the server didn't accept.
      void defaultCommandDispatcher.dispatch(command).catch((error) => {
        console.error('Failed to persist group move:', error);
        setNodes((nds) =>
          nds.map((n) => {
            const move = moves.find((m) => m.objectId === n.id);
            return move ? { ...n, position: move.prevPosition } : n;
          }),
        );
      });
    },
    [viewId, batchPersistFn, onCommandDispatched, onNodeDragStop, isSnapToGridEnabled, onNodeSelect, onNodeCreate],
  );

  // Shared guard across every whole-graph position mutation (align,
  // distribute, apply-layout): a second op firing while one is still
  // persisting could have its rollback-on-failure handler stomp on the
  // other's (possibly successful, possibly still-selected) positions. One
  // ref+state pair serializes all of them rather than letting align and
  // apply-layout race each other via independent guards.
  const isMutatingGraphRef = React.useRef(false);
  const [isMutatingGraph, setIsMutatingGraph] = useState(false);

  /**
   * Align/distribute the current multi-selection along an axis (F014).
   * Positions are computed synchronously (pure domain functions) and applied
   * to local node state immediately so the UI doesn't wait on an in-flight
   * persist; `batchPersistFn` runs in the background via the command for
   * undo history + server sync, and is reverted on failure.
   */
  const dispatchAlignOperation = useCallback(
    (operation: AlignOperation, minNodes: number) => {
      if (isMutatingGraphRef.current) return;

      const selectedIdSet = new Set(selectedNodeIds);
      const selected = nodes.filter((n) => selectedIdSet.has(n.id));
      if (selected.length < minNodes) return;

      isMutatingGraphRef.current = true;
      setIsMutatingGraph(true);

      let alignableNodes: AlignableNode[];
      let positionById: Map<string, CanvasPosition>;
      try {
        alignableNodes = selected.map(toAlignableNode);
        const positions =
          operation.type === 'align'
            ? alignNodes(alignableNodes, operation.axis)
            : distributeNodes(alignableNodes, operation.axis);
        positionById = new Map(alignableNodes.map((n, i) => [n.id, positions[i]!]));
      } catch (error) {
        // A synchronous throw here must still release the shared guard —
        // otherwise both the alignment toolbar and the layout menu would be
        // stuck disabled for the rest of the session.
        console.error('Failed to compute alignment:', error);
        isMutatingGraphRef.current = false;
        setIsMutatingGraph(false);
        return;
      }

      const previousPositionById = new Map(alignableNodes.map((n) => [n.id, n.position]));

      setNodes((nds) =>
        nds.map((n) => {
          const position = positionById.get(n.id);
          return position ? { ...n, position } : n;
        }),
      );

      const command = new AlignNodesCommand({
        viewId,
        nodes: alignableNodes,
        operation,
        persistFn: batchPersistFn,
      });

      if (onCommandDispatched) {
        onCommandDispatched(command);
      }

      // Revert the optimistic update if persistence fails, so the canvas
      // never shows positions the server didn't accept. Only revert a node
      // if it's still sitting exactly where this op put it — if something
      // else (e.g. a plain drag, which isn't gated by this guard) has since
      // moved it, that later change wins instead of being silently clobbered.
      void defaultCommandDispatcher
        .dispatch(command)
        .catch((error) => {
          console.error('Failed to persist alignment:', error);
          setNodes((nds) =>
            nds.map((n) => {
              const attempted = positionById.get(n.id);
              const revertTo = previousPositionById.get(n.id);
              if (!attempted || !revertTo) return n;
              const stillAtAttemptedPosition =
                n.position.x === attempted.x && n.position.y === attempted.y;
              return stillAtAttemptedPosition ? { ...n, position: revertTo } : n;
            }),
          );
        })
        .finally(() => {
          isMutatingGraphRef.current = false;
          setIsMutatingGraph(false);
        });
    },
    [nodes, selectedNodeIds, viewId, batchPersistFn, onCommandDispatched],
  );

  const handleAlign = useCallback(
    (axis: AlignAxis) => dispatchAlignOperation({ type: 'align', axis }, 2),
    [dispatchAlignOperation],
  );

  const handleDistribute = useCallback(
    (axis: 'horizontal' | 'vertical') =>
      dispatchAlignOperation({ type: 'distribute', axis }, 3),
    [dispatchAlignOperation],
  );

  /**
   * Apply a registered layout engine (F015) to the whole graph. Positions
   * are computed synchronously (pure domain function), once, and applied to
   * local node state immediately; the same precomputed positions are handed
   * to `ApplyLayoutCommand` so persistence never re-runs the (potentially
   * expensive, e.g. force-directed) layout math a second time. Shares
   * `isMutatingGraphRef`/`isMutatingGraph` with `dispatchAlignOperation` so
   * the two whole-graph mutations can't race each other.
   */
  const handleApplyLayout = useCallback(
    (engine: LayoutEngineName) => {
      if (isMutatingGraphRef.current) return;
      if (nodes.length === 0) return;

      isMutatingGraphRef.current = true;
      setIsMutatingGraph(true);

      let layoutNodes: AlignableNode[];
      let positionById: Map<string, CanvasPosition>;
      let positions: CanvasPosition[];
      try {
        layoutNodes = nodes.map(toAlignableNode);
        const layoutEdges: LayoutEdge[] = edges.map((e) => ({ source: e.source, target: e.target }));
        positions = applyLayout(layoutNodes, layoutEdges, engine);
        positionById = new Map(layoutNodes.map((n, i) => [n.id, positions[i]!]));
      } catch (error) {
        // A synchronous throw (e.g. a misbehaving third-party engine) must
        // still release the shared guard, or both the alignment toolbar and
        // the layout menu stay stuck disabled for the rest of the session.
        console.error('Failed to compute layout:', error);
        isMutatingGraphRef.current = false;
        setIsMutatingGraph(false);
        return;
      }

      const previousPositionById = new Map(layoutNodes.map((n) => [n.id, n.position]));

      setNodes((nds) =>
        nds.map((n) => {
          const position = positionById.get(n.id);
          return position ? { ...n, position } : n;
        }),
      );

      const command = new ApplyLayoutCommand({
        viewId,
        nodes: layoutNodes,
        positions,
        persistFn: batchPersistFn,
      });

      if (onCommandDispatched) {
        onCommandDispatched(command);
      }

      // Only revert a node if it's still exactly where this op put it — if
      // a plain drag (not gated by this guard) has since moved it, that
      // later change wins instead of being silently clobbered.
      void defaultCommandDispatcher
        .dispatch(command)
        .catch((error) => {
          console.error('Failed to persist layout:', error);
          setNodes((nds) =>
            nds.map((n) => {
              const attempted = positionById.get(n.id);
              const revertTo = previousPositionById.get(n.id);
              if (!attempted || !revertTo) return n;
              const stillAtAttemptedPosition =
                n.position.x === attempted.x && n.position.y === attempted.y;
              return stillAtAttemptedPosition ? { ...n, position: revertTo } : n;
            }),
          );
        })
        .finally(() => {
          isMutatingGraphRef.current = false;
          setIsMutatingGraph(false);
        });
    },
    [nodes, edges, viewId, batchPersistFn, onCommandDispatched],
  );

  if (dragStopHandlerRef) {
    dragStopHandlerRef.current = handleNodeDragStop;
  }
  if (onDragStopReady) {
    onDragStopReady(handleNodeDragStop);
  }

  const [canUndo, setCanUndo] = useState(() => defaultCommandDispatcher.canUndo());
  const [canRedo, setCanRedo] = useState(() => defaultCommandDispatcher.canRedo());

  useEffect(() => {
    return defaultCommandDispatcher.subscribe(() => {
      setCanUndo(defaultCommandDispatcher.canUndo());
      setCanRedo(defaultCommandDispatcher.canRedo());
    });
  }, []);

  const handleUndo = useCallback(async () => {
    if (isMutatingGraphRef.current) return;
    const cmd = defaultCommandDispatcher.peekUndo();
    if (!cmd) return;
    isMutatingGraphRef.current = true;
    setIsMutatingGraph(true);
    try {
      await defaultCommandDispatcher.undo();
      if ('applyCanvasUpdate' in cmd && typeof cmd.applyCanvasUpdate === 'function') {
        cmd.applyCanvasUpdate(setNodes, setEdges, 'undo');
      }
      if (cmd instanceof UpdateNodeMetadataCommand) {
        if (onNodeMetadataUpdate) {
          onNodeMetadataUpdate(cmd.params.nodeId, cmd.params.prevData);
        }
        if (onNodeRename) {
          onNodeRename(
            cmd.params.nodeId,
            String(cmd.params.prevData.label ?? ''),
            String(cmd.params.newData.label ?? ''),
          );
        }
      } else if (cmd instanceof ConnectNodesCommand) {
        if (onEdgeDisconnect) {
          onEdgeDisconnect(cmd.params.edge.id);
        }
      } else if (cmd instanceof UpdateEdgeDataCommand && onEdgeLabelChange) {
        onEdgeLabelChange(
          cmd.params.edgeId,
          cmd.params.prevLabel ?? '',
          cmd.params.newLabel ?? '',
        );
      }
    } catch (error) {
      console.error('Failed to undo command:', error);
    } finally {
      isMutatingGraphRef.current = false;
      setIsMutatingGraph(false);
    }
  }, [onNodeRename, onNodeMetadataUpdate, onEdgeDisconnect, onEdgeLabelChange]);

  const handleRedo = useCallback(async () => {
    if (isMutatingGraphRef.current) return;
    const cmd = defaultCommandDispatcher.peekRedo();
    if (!cmd) return;
    isMutatingGraphRef.current = true;
    setIsMutatingGraph(true);
    try {
      await defaultCommandDispatcher.redo();
      if ('applyCanvasUpdate' in cmd && typeof cmd.applyCanvasUpdate === 'function') {
        cmd.applyCanvasUpdate(setNodes, setEdges, 'execute');
      }
      if (cmd instanceof UpdateNodeMetadataCommand) {
        if (onNodeMetadataUpdate) {
          onNodeMetadataUpdate(cmd.params.nodeId, cmd.params.newData);
        }
        if (onNodeRename) {
          onNodeRename(
            cmd.params.nodeId,
            String(cmd.params.newData.label ?? ''),
            String(cmd.params.prevData.label ?? ''),
          );
        }
      } else if (cmd instanceof ConnectNodesCommand) {
        if (onEdgeConnect) {
          onEdgeConnect(cmd.params.edge);
        }
      } else if (cmd instanceof UpdateEdgeDataCommand && onEdgeLabelChange) {
        onEdgeLabelChange(
          cmd.params.edgeId,
          cmd.params.newLabel ?? '',
          cmd.params.prevLabel ?? '',
        );
      }
    } catch (error) {
      console.error('Failed to redo command:', error);
    } finally {
      isMutatingGraphRef.current = false;
      setIsMutatingGraph(false);
    }
  }, [onNodeRename, onNodeMetadataUpdate, onEdgeConnect, onEdgeLabelChange]);

  const [isTemplatePickerOpen, setIsTemplatePickerOpen] = useState(false);

  const handleAddNode = useCallback(
    (kind: ShapeKind, customPos?: { x: number; y: number }) => {
      let flowPos = customPos ?? { x: 250, y: 180 };
      if (!customPos) {
        const flowBounds = containerRef.current?.getBoundingClientRect();
        const centerX = flowBounds ? flowBounds.width / 2 : 400;
        const centerY = flowBounds ? flowBounds.height / 2 : 300;

        try {
          if (flowBounds && reactFlow.screenToFlowPosition) {
            flowPos = reactFlow.screenToFlowPosition({
              x: flowBounds.left + centerX,
              y: flowBounds.top + centerY,
            });
          }
        } catch {
          // Fallback for SSR or mock environments
        }
      }

      const jitterX = customPos ? 0 : Math.round((Math.random() - 0.5) * 80);
      const jitterY = customPos ? 0 : Math.round((Math.random() - 0.5) * 80);

      const id = `${kind}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      const defaultLabels: Record<string, string> = {
        system: 'New System',
        application: 'New Service',
        database: 'New Database',
        queue: 'New Message Queue',
        person: 'User / Actor',
        component: 'New Component',
        group: 'New Boundary Group',
      };

      const canvasNode: CanvasNode = {
        id,
        type: kind === 'database' ? 'database' : kind,
        position: {
          x: Math.round((flowPos?.x ?? 250) + jitterX),
          y: Math.round((flowPos?.y ?? 180) + jitterY),
        },
        data: {
          label: defaultLabels[kind] ?? 'New Node',
          kind,
          description: '',
          status: 'active',
        },
        ...(kind === 'group' ? { width: 320, height: 200 } : {}),
      };

      const command = new CreateNodeCommand({
        viewId,
        node: canvasNode,
      });

      if (onCommandDispatched) {
        onCommandDispatched(command);
      }
      void defaultCommandDispatcher.dispatch(command);

      const flowNode = toFlowNode(canvasNode);
      setNodes((nds) => [...nds, flowNode]);
      setClipboardNode(flowNode);
      useCanvasStore.getState().setSelectedNodes([id]);
      if (onNodeSelect) {
        onNodeSelect(id);
      }
      if (onNodeCreate) {
        onNodeCreate(canvasNode);
      }
    },
    [viewId, onCommandDispatched, reactFlow, onNodeSelect, onNodeCreate],
  );

  const handleNodeContextMenu = useCallback(
    (event: React.MouseEvent, node: Node) => {
      event.preventDefault();
      event.stopPropagation();
      setContextMenu({
        type: 'node',
        x: event.clientX,
        y: event.clientY,
        node,
      });
    },
    [],
  );

  const handleEdgeContextMenu = useCallback(
    (event: React.MouseEvent, edge: Edge) => {
      event.preventDefault();
      event.stopPropagation();
      setContextMenu({
        type: 'edge',
        x: event.clientX,
        y: event.clientY,
        edge,
      });
    },
    [],
  );

  const handlePaneContextMenu = useCallback(
    (event: MouseEvent | React.MouseEvent) => {
      event.preventDefault();
      let flowPos = { x: 250, y: 180 };
      try {
        if (reactFlow.screenToFlowPosition) {
          flowPos = reactFlow.screenToFlowPosition({
            x: event.clientX,
            y: event.clientY,
          });
        }
      } catch {
        // fallback
      }
      setContextMenu({
        type: 'pane',
        x: event.clientX,
        y: event.clientY,
        flowX: flowPos.x,
        flowY: flowPos.y,
      });
    },
    [reactFlow],
  );

  const handleContextRenameNode = useCallback((node: Node) => {
    setEditingNodeId(node.id);
  }, []);

  const handleContextDuplicateNode = useCallback(
    async (nodeToDuplicate: Node) => {
      const kind =
        ((nodeToDuplicate.data?.kind as ShapeKind) ||
        (nodeToDuplicate.type as ShapeKind) ||
        'application');
      const label = String(nodeToDuplicate.data?.label || 'Object');
      const newId = `${kind}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

      const canvasNode: CanvasNode = {
        id: newId,
        type: nodeToDuplicate.type ?? (kind === 'database' ? 'database' : kind),
        position: {
          x: nodeToDuplicate.position.x + 40,
          y: nodeToDuplicate.position.y + 40,
        },
        data: {
          ...nodeToDuplicate.data,
          label: `${label} (Copy)`,
        },
      };

      const command = new CreateNodeCommand({
        viewId,
        node: canvasNode,
      });

      if (onCommandDispatched) {
        onCommandDispatched(command);
      }
      await defaultCommandDispatcher.dispatch(command);

      const flowNode = toFlowNode(canvasNode);
      setNodes((nds) => [...nds, flowNode]);
      setClipboardNode(flowNode);
      useCanvasStore.getState().setSelectedNodes([newId]);
      if (onNodeSelect) {
        onNodeSelect(newId);
      }
      if (onNodeCreate) {
        onNodeCreate(canvasNode);
      }
    },
    [viewId, onCommandDispatched, onNodeSelect, onNodeCreate],
  );

  const handleContextDeleteNode = useCallback(
    async (nodeToDelete: Node) => {
      const connectedEdges: CanvasEdge[] = edges
        .filter((e) => e.source === nodeToDelete.id || e.target === nodeToDelete.id)
        .map((e) => ({
          id: e.id,
          source: e.source,
          target: e.target,
          type: e.type,
          label: typeof e.label === 'string' ? e.label : undefined,
          animated: e.animated,
          data: e.data as Record<string, unknown>,
        }));

      const nodeData = (nodeToDelete.data ?? {}) as Record<string, unknown>;
      const canvasNode: CanvasNode = {
        id: nodeToDelete.id,
        type: nodeToDelete.type ?? 'system',
        position: { x: nodeToDelete.position.x, y: nodeToDelete.position.y },
        data: {
          label: typeof nodeData.label === 'string' ? nodeData.label : nodeToDelete.id,
          ...nodeData,
        },
      };

      const command = new DeleteNodeCommand({
        viewId,
        node: canvasNode,
        connectedEdges,
      });

      if (onCommandDispatched) {
        onCommandDispatched(command);
      }
      await defaultCommandDispatcher.dispatch(command);

      if (onNodeDelete) {
        onNodeDelete(nodeToDelete.id);
      }

      setNodes((nds) => nds.filter((n) => n.id !== nodeToDelete.id));
      setEdges((eds) =>
        eds.filter((e) => e.source !== nodeToDelete.id && e.target !== nodeToDelete.id),
      );

      useCanvasStore.getState().clearSelection();
      if (onNodeSelect) {
        onNodeSelect(null);
      }
    },
    [edges, viewId, onCommandDispatched, onNodeDelete, onNodeSelect],
  );

  const handleContextAddToView = useCallback(
    (node: Node) => {
      if (onAddToView) {
        onAddToView(node.id);
      }
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('canvas:add-to-view', {
            detail: { nodeId: node.id },
          }),
        );
      }
    },
    [onAddToView],
  );

  const handleContextDrillIn = useCallback(
    (node: Node) => {
      if (onDrillIn) {
        onDrillIn(node.id);
      }
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('canvas:drill-in', {
            detail: { nodeId: node.id },
          }),
        );
      }
    },
    [onDrillIn],
  );

  const handleContextEditEdgeLabel = useCallback((edge: Edge) => {
    setEditingEdgeId(edge.id);
  }, []);

  const handleContextReverseEdge = useCallback(
    async (edge: Edge) => {
      const edgeData = (edge.data || {}) as Record<string, unknown>;
      const revCommand = new ReverseEdgeCommand({
        edgeId: edge.id,
        prevSource: edge.source,
        newSource: edge.target,
        prevTarget: edge.target,
        newTarget: edge.source,
        prevSourceHandle: edge.sourceHandle ?? null,
        newSourceHandle: edge.targetHandle ?? null,
        prevTargetHandle: edge.targetHandle ?? null,
        newTargetHandle: edge.sourceHandle ?? null,
      });

      if (onCommandDispatched) {
        onCommandDispatched(revCommand);
      }
      await defaultCommandDispatcher.dispatch(revCommand);
      revCommand.applyCanvasUpdate(setNodes, setEdges, 'execute');

      if (onEdgeReconnect) {
        const updatedCanvasEdge: CanvasEdge = {
          id: edge.id,
          source: edge.target,
          target: edge.source,
          sourceHandle: edge.targetHandle ?? undefined,
          targetHandle: edge.sourceHandle ?? undefined,
          type: edge.type ?? 'icepanel',
          label: typeof edge.label === 'string' ? edge.label : '',
          data: {
            ...edgeData,
            sourceHandle: edge.targetHandle ?? undefined,
            targetHandle: edge.sourceHandle ?? undefined,
          },
        };
        onEdgeReconnect(
          edge as unknown as CanvasEdge,
          {
            source: edge.target,
            target: edge.source,
            sourceHandle: edge.targetHandle ?? null,
            targetHandle: edge.sourceHandle ?? null,
          },
          updatedCanvasEdge,
        );
      }
    },
    [onCommandDispatched, onEdgeReconnect],
  );

  const handleContextDuplicateEdge = useCallback(
    async (edge: Edge) => {
      const newEdgeId = `conn-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      const label = typeof edge.label === 'string' ? edge.label : 'Sends data to';
      const canvasEdge: CanvasEdge = {
        id: newEdgeId,
        source: edge.source,
        target: edge.target,
        sourceHandle: edge.sourceHandle ?? undefined,
        targetHandle: edge.targetHandle ?? undefined,
        type: 'icepanel',
        label,
        data: {
          ...(edge.data || {}),
          label,
        },
      };

      const command = new ConnectNodesCommand({
        viewId,
        edge: canvasEdge,
      });

      if (onCommandDispatched) {
        onCommandDispatched(command);
      }
      await defaultCommandDispatcher.dispatch(command);

      const flowEdge: Edge = {
        id: newEdgeId,
        source: edge.source,
        target: edge.target,
        sourceHandle: edge.sourceHandle,
        targetHandle: edge.targetHandle,
        type: 'icepanel',
        label,
        selected: true,
        data: canvasEdge.data,
      };

      setEdges((eds) => [...eds.map((e) => ({ ...e, selected: false })), flowEdge]);
      useCanvasStore.getState().setSelectedEdges([newEdgeId]);
      useCanvasStore.getState().setSelectedNodes([]);

      if (onEdgeConnect) {
        onEdgeConnect(canvasEdge);
      }
      if (onEdgeSelect) {
        onEdgeSelect(newEdgeId);
      }
      if (onNodeSelect) {
        onNodeSelect(null);
      }
    },
    [viewId, onCommandDispatched, onEdgeConnect, onEdgeSelect, onNodeSelect],
  );

  const handleContextDeleteEdge = useCallback(
    async (edge: Edge) => {
      const delCommand = new DeleteEdgeCommand({ edge });
      if (onCommandDispatched) {
        onCommandDispatched(delCommand);
      }
      await defaultCommandDispatcher.dispatch(delCommand);
      delCommand.applyCanvasUpdate(setNodes, setEdges, 'execute');

      useCanvasStore.getState().setSelectedEdges([]);
      if (onEdgeSelect) {
        onEdgeSelect(null);
      }
    },
    [onCommandDispatched, onEdgeSelect],
  );

  const handleContextAddObject = useCallback(
    (kind: ShapeKind, position: { x: number; y: number }) => {
      handleAddNode(kind, position);
    },
    [handleAddNode],
  );

  const handleCopySelection = useCallback(() => {
    const curSelectedNodeIds = useCanvasStore.getState().selectedNodeIds;
    if (curSelectedNodeIds.length === 0) return;

    const selectedNodes = nodes.filter((n) => curSelectedNodeIds.includes(n.id));
    const selectedIdSet = new Set(curSelectedNodeIds);

    // Internal edges: edges whose source AND target are in the selected nodes
    const internalEdges = edges.filter(
      (e) => selectedIdSet.has(e.source) && selectedIdSet.has(e.target),
    );

    setCanvasClipboard({
      nodes: selectedNodes,
      edges: internalEdges,
    });

    if (selectedNodes.length > 0) {
      setClipboardNode(selectedNodes[0] ?? null);
    }
  }, [nodes, edges]);

  const handlePasteSelection = useCallback(
    async (targetPosition?: { x: number; y: number }) => {
      const clipboard = getCanvasClipboard();
      if (!clipboard || clipboard.nodes.length === 0) {
        return;
      }

      const { nodes: clipNodes, edges: clipEdges } = clipboard;

      // Determine offset
      let dx = 40;
      let dy = 40;
      if (targetPosition) {
        const minX = Math.min(...clipNodes.map((n) => n.position.x));
        const minY = Math.min(...clipNodes.map((n) => n.position.y));
        dx = targetPosition.x - minX;
        dy = targetPosition.y - minY;
      }

      const idMap = new Map<string, string>();
      const newCanvasNodes: CanvasNode[] = clipNodes.map((node) => {
        const kind =
          ((node.data?.kind as ShapeKind) ||
          (node.type as ShapeKind) ||
          'application');
        const label = String(node.data?.label || 'Object');
        const newId = `${kind}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
        idMap.set(node.id, newId);

        return {
          id: newId,
          type: node.type ?? (kind === 'database' ? 'database' : kind),
          position: {
            x: Math.round(node.position.x + dx),
            y: Math.round(node.position.y + dy),
          },
          data: {
            ...node.data,
            label: `${label} (Paste)`,
          },
        };
      });

      const newCanvasEdges: CanvasEdge[] = clipEdges
        .filter((e) => idMap.has(e.source) && idMap.has(e.target))
        .map((e) => ({
          id: `edge-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
          source: idMap.get(e.source)!,
          target: idMap.get(e.target)!,
          type: e.type ?? 'icepanel',
          label: typeof e.label === 'string' ? e.label : undefined,
          animated: e.animated,
          data: e.data as Record<string, unknown>,
        }));

      const command = new PasteSelectionCommand({
        viewId,
        nodes: newCanvasNodes,
        edges: newCanvasEdges,
      });

      if (onCommandDispatched) {
        onCommandDispatched(command);
      }
      await defaultCommandDispatcher.dispatch(command);

      const newFlowNodes = newCanvasNodes.map(toFlowNode);
      const newFlowEdges: Edge[] = newCanvasEdges.map((e) => ({
        id: e.id,
        source: e.source,
        target: e.target,
        type: e.type ?? 'icepanel',
        label: e.label,
        animated: e.animated,
        data: e.data,
      }));

      setNodes((nds) => [...nds, ...newFlowNodes]);
      setEdges((eds) => [...eds, ...newFlowEdges]);

      const newNodeIds = newCanvasNodes.map((n) => n.id);
      useCanvasStore.getState().setSelectedNodes(newNodeIds);
      useCanvasStore.getState().setSelectedEdges(newCanvasEdges.map((e) => e.id));
      if (onNodeSelect && newNodeIds.length > 0) {
        onNodeSelect(newNodeIds[0] ?? null);
      }
      if (onNodeCreate) {
        for (const n of newCanvasNodes) {
          onNodeCreate(n);
        }
      }
    },
    [viewId, onCommandDispatched, onNodeSelect, onNodeCreate],
  );

  const handleDuplicateSelection = useCallback(
    async (offset = { x: 30, y: 30 }) => {
      const curSelectedNodeIds = useCanvasStore.getState().selectedNodeIds;
      const curSelectedEdgeIds = useCanvasStore.getState().selectedEdgeIds;

      // Duplicate selected edge(s) if only edge(s) are selected
      if (curSelectedNodeIds.length === 0 && curSelectedEdgeIds.length > 0) {
        const edgesToDup = edges.filter((e) => curSelectedEdgeIds.includes(e.id));
        if (edgesToDup.length === 0) return;

        const newCanvasEdges: CanvasEdge[] = [];
        const newFlowEdges: Edge[] = [];

        for (const edge of edgesToDup) {
          const newEdgeId = `conn-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
          const label = typeof edge.label === 'string' ? edge.label : 'Sends data to';
          const canvasEdge: CanvasEdge = {
            id: newEdgeId,
            source: edge.source,
            target: edge.target,
            sourceHandle: edge.sourceHandle ?? undefined,
            targetHandle: edge.targetHandle ?? undefined,
            type: 'icepanel',
            label,
            data: {
              ...(edge.data || {}),
              label,
            },
          };
          newCanvasEdges.push(canvasEdge);
          newFlowEdges.push({
            id: newEdgeId,
            source: edge.source,
            target: edge.target,
            sourceHandle: edge.sourceHandle,
            targetHandle: edge.targetHandle,
            type: 'icepanel',
            label,
            selected: true,
            data: canvasEdge.data,
          });
        }

        const command = new DuplicateSelectionCommand({
          viewId,
          nodes: [],
          edges: newCanvasEdges,
        });

        if (onCommandDispatched) {
          onCommandDispatched(command);
        }
        await defaultCommandDispatcher.dispatch(command);

        setEdges((eds) => [...eds.map((e) => ({ ...e, selected: false })), ...newFlowEdges]);
        useCanvasStore.getState().setSelectedEdges(newFlowEdges.map((e) => e.id));
        useCanvasStore.getState().setSelectedNodes([]);

        for (const ne of newCanvasEdges) {
          if (onEdgeConnect) onEdgeConnect(ne);
        }
        if (newFlowEdges[0] && onEdgeSelect) {
          onEdgeSelect(newFlowEdges[0].id);
        }
        if (onNodeSelect) {
          onNodeSelect(null);
        }
        return;
      }

      if (curSelectedNodeIds.length === 0) return;

      const selectedNodes = nodes.filter((n) => curSelectedNodeIds.includes(n.id));
      const selectedIdSet = new Set(curSelectedNodeIds);
      const internalEdges = edges.filter(
        (e) => selectedIdSet.has(e.source) && selectedIdSet.has(e.target),
      );

      const idMap = new Map<string, string>();
      const newCanvasNodes: CanvasNode[] = selectedNodes.map((node) => {
        const kind =
          ((node.data?.kind as ShapeKind) ||
          (node.type as ShapeKind) ||
          'application');
        const label = String(node.data?.label || 'Object');
        const newId = `${kind}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
        idMap.set(node.id, newId);

        return {
          id: newId,
          type: node.type ?? (kind === 'database' ? 'database' : kind),
          position: {
            x: Math.round(node.position.x + offset.x),
            y: Math.round(node.position.y + offset.y),
          },
          data: {
            ...node.data,
            label: `${label} (Copy)`,
          },
        };
      });

      const newCanvasEdges: CanvasEdge[] = internalEdges
        .filter((e) => idMap.has(e.source) && idMap.has(e.target))
        .map((e) => ({
          id: `edge-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
          source: idMap.get(e.source)!,
          target: idMap.get(e.target)!,
          type: e.type ?? 'icepanel',
          label: typeof e.label === 'string' ? e.label : undefined,
          animated: e.animated,
          data: e.data as Record<string, unknown>,
        }));

      const command = new DuplicateSelectionCommand({
        viewId,
        nodes: newCanvasNodes,
        edges: newCanvasEdges,
      });

      if (onCommandDispatched) {
        onCommandDispatched(command);
      }
      await defaultCommandDispatcher.dispatch(command);

      const newFlowNodes = newCanvasNodes.map(toFlowNode);
      const newFlowEdges: Edge[] = newCanvasEdges.map((e) => ({
        id: e.id,
        source: e.source,
        target: e.target,
        type: e.type ?? 'icepanel',
        label: e.label,
        animated: e.animated,
        data: e.data,
      }));

      setNodes((nds) => [...nds, ...newFlowNodes]);
      setEdges((eds) => [...eds, ...newFlowEdges]);

      const newNodeIds = newCanvasNodes.map((n) => n.id);
      useCanvasStore.getState().setSelectedNodes(newNodeIds);
      useCanvasStore.getState().setSelectedEdges(newCanvasEdges.map((e) => e.id));
      if (onNodeSelect && newNodeIds.length > 0) {
        onNodeSelect(newNodeIds[0] ?? null);
      }
      if (onNodeCreate) {
        for (const n of newCanvasNodes) {
          onNodeCreate(n);
        }
      }
    },
    [nodes, edges, viewId, onCommandDispatched, onNodeSelect, onNodeCreate],
  );

  const handleContextPaste = useCallback(
    async (position: { x: number; y: number }) => {
      const clipboard = getCanvasClipboard();
      if (clipboard && clipboard.nodes.length > 0) {
        await handlePasteSelection(position);
        return;
      }

      const source =
        clipboardNode ||
        (selectedNodeIds.length > 0 ? nodes.find((n) => n.id === selectedNodeIds[0]) : null);
      if (!source) return;

      const kind =
        ((source.data?.kind as ShapeKind) ||
        (source.type as ShapeKind) ||
        'application');
      const label = String(source.data?.label || 'Object');
      const newId = `${kind}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

      const canvasNode: CanvasNode = {
        id: newId,
        type: source.type ?? (kind === 'database' ? 'database' : kind),
        position: {
          x: Math.round(position.x),
          y: Math.round(position.y),
        },
        data: {
          ...source.data,
          label: `${label} (Paste)`,
        },
      };

      const command = new CreateNodeCommand({
        viewId,
        node: canvasNode,
      });

      if (onCommandDispatched) {
        onCommandDispatched(command);
      }
      await defaultCommandDispatcher.dispatch(command);

      const flowNode = toFlowNode(canvasNode);
      setNodes((nds) => [...nds, flowNode]);
      useCanvasStore.getState().setSelectedNodes([newId]);
      if (onNodeSelect) {
        onNodeSelect(newId);
      }
      if (onNodeCreate) {
        onNodeCreate(canvasNode);
      }
    },
    [handlePasteSelection, clipboardNode, selectedNodeIds, nodes, viewId, onCommandDispatched, onNodeSelect, onNodeCreate],
  );

  const handleContextSelectAll = useCallback(() => {
    setNodes((nds) => nds.map((n) => ({ ...n, selected: true })));
    useCanvasStore.getState().setSelectedNodes(nodes.map((n) => n.id));
  }, [nodes]);

  const handleContextFitView = useCallback(() => {
    try {
      reactFlow.fitView({ padding: 0.2, duration: 250 });
    } catch {
      // fallback
    }
  }, [reactFlow]);

  const handleContextAutoLayout = useCallback(() => {
    handleApplyLayout('layered');
  }, [handleApplyLayout]);

  const onConnectStart = useCallback(
    (_: MouseEvent | TouchEvent, params: { nodeId: string | null; handleId: string | null; handleType: 'source' | 'target' | null }) => {
      connectStartRef.current = params;
      connectionMadeRef.current = false;
    },
    [],
  );

  const onConnect = useCallback(
    (connection: Connection) => {
      if (!connection.source || !connection.target) return;
      connectionMadeRef.current = true;
      const edgeId = `conn-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      const hasSpecificHandle = Boolean(connection.sourceHandle || connection.targetHandle);
      const canvasEdge: CanvasEdge = {
        id: edgeId,
        source: connection.source,
        target: connection.target,
        sourceHandle: connection.sourceHandle ?? undefined,
        targetHandle: connection.targetHandle ?? undefined,
        type: 'icepanel',
        label: 'Sends data to',
        data: {
          sourceHandle: connection.sourceHandle ?? undefined,
          targetHandle: connection.targetHandle ?? undefined,
          routing: hasSpecificHandle ? 'manual' : 'auto',
          label: 'Sends data to',
        },
      };

      const command = new ConnectNodesCommand({
        viewId,
        edge: canvasEdge,
      });

      if (onCommandDispatched) {
        onCommandDispatched(command);
      }
      void defaultCommandDispatcher.dispatch(command);

      setEdges((eds) => [
        ...eds,
        {
          id: edgeId,
          source: connection.source,
          target: connection.target,
          sourceHandle: connection.sourceHandle,
          targetHandle: connection.targetHandle,
          type: 'icepanel',
          label: 'Sends data to',
          data: canvasEdge.data,
        },
      ]);

      if (onEdgeConnect) {
        onEdgeConnect(canvasEdge);
      }

      useCanvasStore.getState().setSelectedEdges([edgeId]);
      useCanvasStore.getState().setSelectedNodes([]);
      if (onEdgeSelect) {
        onEdgeSelect(edgeId);
      }
      if (onNodeSelect) {
        onNodeSelect(null);
      }
    },
    [viewId, onCommandDispatched, onEdgeConnect, onEdgeSelect, onNodeSelect],
  );

  const onConnectEnd = useCallback(
    (event: MouseEvent | TouchEvent) => {
      const startParams = connectStartRef.current;
      const made = connectionMadeRef.current;
      connectStartRef.current = null;
      connectionMadeRef.current = false;

      if (made || !startParams?.nodeId) {
        return;
      }

      const clientX = 'clientX' in event ? event.clientX : event.touches?.[0]?.clientX ?? 0;
      const clientY = 'clientY' in event ? event.clientY : event.touches?.[0]?.clientY ?? 0;

      if (!clientX && !clientY) return;

      let flowPos = { x: 0, y: 0 };
      try {
        flowPos = reactFlow.screenToFlowPosition({ x: clientX, y: clientY });
      } catch {
        flowPos = { x: clientX, y: clientY };
      }

      setQuickConnectPopover({
        isOpen: true,
        sourceNodeId: startParams.nodeId,
        sourceHandleId: startParams.handleId,
        screenPosition: { x: clientX, y: clientY },
        flowPosition: flowPos,
      });
    },
    [reactFlow],
  );

  const handleContextAddConnection = useCallback(
    (node: Node) => {
      const otherNode = nodes.find((n) => n.id !== node.id);
      if (otherNode) {
        onConnect({
          source: node.id,
          target: otherNode.id,
          sourceHandle: null,
          targetHandle: null,
        });
      }
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('canvas:add-connection', {
            detail: { sourceNodeId: node.id },
          }),
        );
      }
    },
    [nodes, onConnect],
  );

  const onReconnect = useCallback(
    (oldEdge: Edge, newConnection: Connection) => {
      if (!newConnection.source || !newConnection.target) return;

      const edgeData = (oldEdge.data || {}) as Record<string, unknown>;
      const hasSpecificHandle = Boolean(newConnection.sourceHandle || newConnection.targetHandle);

      const updatedCanvasEdge: CanvasEdge = {
        id: oldEdge.id,
        source: newConnection.source,
        target: newConnection.target,
        sourceHandle: newConnection.sourceHandle ?? undefined,
        targetHandle: newConnection.targetHandle ?? undefined,
        type: oldEdge.type ?? 'icepanel',
        label: typeof oldEdge.label === 'string' ? oldEdge.label : (edgeData.label as string) ?? '',
        data: {
          ...edgeData,
          sourceHandle: newConnection.sourceHandle ?? undefined,
          targetHandle: newConnection.targetHandle ?? undefined,
          routing: hasSpecificHandle ? 'manual' : (edgeData.routing ?? 'auto'),
        },
      };

      setEdges((eds) => reconnectEdge(oldEdge, newConnection, eds));

      if (onEdgeReconnect) {
        onEdgeReconnect(oldEdge as unknown as CanvasEdge, newConnection, updatedCanvasEdge);
      }
    },
    [onEdgeReconnect],
  );

  const handleDeleteSelected = useCallback(async () => {
    if (isMutatingGraphRef.current) return;
    const curSelectedNodeIds = useCanvasStore.getState().selectedNodeIds;
    const curSelectedEdgeIds = useCanvasStore.getState().selectedEdgeIds;

    if (curSelectedNodeIds.length === 0 && curSelectedEdgeIds.length === 0) return;

    for (const nodeId of curSelectedNodeIds) {
      const nodeToDelete = nodes.find((n) => n.id === nodeId);
      if (!nodeToDelete) continue;
      const connectedEdges: CanvasEdge[] = edges
        .filter((e) => e.source === nodeId || e.target === nodeId)
        .map((e) => ({
          id: e.id,
          source: e.source,
          target: e.target,
          type: e.type,
          label: typeof e.label === 'string' ? e.label : undefined,
          animated: e.animated,
          data: e.data as Record<string, unknown>,
        }));

      const nodeData = (nodeToDelete.data ?? {}) as Record<string, unknown>;
      const canvasNode: CanvasNode = {
        id: nodeToDelete.id,
        type: nodeToDelete.type ?? 'system',
        position: { x: nodeToDelete.position.x, y: nodeToDelete.position.y },
        data: {
          label: typeof nodeData.label === 'string' ? nodeData.label : nodeToDelete.id,
          ...nodeData,
        },
      };

      const command = new DeleteNodeCommand({
        viewId,
        node: canvasNode,
        connectedEdges,
      });

      if (onCommandDispatched) {
        onCommandDispatched(command);
      }
      await defaultCommandDispatcher.dispatch(command);

      if (onNodeDelete) {
        onNodeDelete(nodeId);
      }
    }

    setNodes((nds) => nds.filter((n) => !curSelectedNodeIds.includes(n.id)));
    setEdges((eds) =>
      eds.filter(
        (e) =>
          !curSelectedEdgeIds.includes(e.id) &&
          !curSelectedNodeIds.includes(e.source) &&
          !curSelectedNodeIds.includes(e.target),
      ),
    );

    useCanvasStore.getState().clearSelection();
    if (onNodeSelect) {
      onNodeSelect(null);
    }
  }, [nodes, edges, viewId, onCommandDispatched, onNodeSelect, onNodeDelete]);

  const handleSelectTemplate = useCallback(
    (templateId: TemplateId) => {
      let objectCounter = 0;
      let connectionCounter = 0;
      const instantiated = instantiateTemplate({
        templateId,
        architectureId: 'arch-studio' as ArchitectureId,
        versionId: 'v1' as VersionId,
        createObjectId: () => `obj-${++objectCounter}-${Date.now().toString(36)}` as ObjectId,
        createConnectionId: () => `conn-${++connectionCounter}-${Date.now().toString(36)}` as ConnectionId,
      });

      const { nodes: projectedNodes, edges: projectedEdges } = projectViewModelToCanvas({
        objects: instantiated.objects,
        connections: instantiated.connections.map((c) => ({
          id: c.id,
          sourceId: c.sourceObjectId,
          targetId: c.targetObjectId,
          kind: c.kind,
          description: c.description,
        })),
      });

      const layoutNodes = projectedNodes.map(toAlignableNode);
      const layoutEdges: LayoutEdge[] = projectedEdges.map((e) => ({
        source: e.source,
        target: e.target,
      }));

      let positions: CanvasPosition[] = [];
      try {
        positions = applyLayout(layoutNodes, layoutEdges, 'layered');
      } catch {
        // Fallback to existing positions
      }

      const positionById = new Map(layoutNodes.map((n, i) => [n.id, positions[i] ?? n.position]));

      const laidOutNodes: CanvasNode[] = projectedNodes.map((n) => ({
        ...n,
        position: positionById.get(n.id) ?? n.position,
      }));

      setNodes(laidOutNodes.map(toFlowNode));
      setEdges(projectedEdges.map(toFlowEdge));
      useCanvasStore.getState().clearSelection();
      setIsTemplatePickerOpen(false);
      setTimeout(() => {
        try {
          reactFlow.fitView({ padding: 0.2, duration: 300 });
        } catch {
          // ignore
        }
      }, 50);
    },
    [reactFlow],
  );

  useEffect(() => {
    setNodes((currentNodes) => {
      const currentMap = new Map(currentNodes.map((n) => [n.id, n]));
      const newInitialMap = new Map<string, { x: number; y: number }>();
      let hasRealChange = currentNodes.length !== initialNodes.length;

      const updatedNodes = initialNodes.map((node) => {
        newInitialMap.set(node.id, { x: node.position.x, y: node.position.y });
        const existing = currentMap.get(node.id);
        const flowNode = toFlowNode(node);
        if (!existing) {
          hasRealChange = true;
          return flowNode;
        }

        const prevInitialPos = prevInitialPositionsRef.current.get(node.id);
        const positionChangedByParent =
          prevInitialPos !== undefined &&
          ((Number.isFinite(node.position.x) &&
            Number.isFinite(prevInitialPos.x) &&
            Math.abs(prevInitialPos.x - node.position.x) > 0.001) ||
           (Number.isFinite(node.position.y) &&
            Number.isFinite(prevInitialPos.y) &&
            Math.abs(prevInitialPos.y - node.position.y) > 0.001));

        if (positionChangedByParent) {
          hasRealChange = true;
        }

        const rawPos = positionChangedByParent ? node.position : (existing.position ?? node.position);
        const position = {
          x: Number.isFinite(rawPos?.x) ? rawPos.x : 0,
          y: Number.isFinite(rawPos?.y) ? rawPos.y : 0,
        };

        const existingLabel = (existing.data?.label as string) ?? '';
        const nodeLabel = (node.data?.label as string) ?? '';
        if (existingLabel !== nodeLabel) {
          hasRealChange = true;
        }

        return {
          ...existing,
          position,
          data: { ...existing.data, ...node.data },
        };
      });

      prevInitialPositionsRef.current = newInitialMap;
      if (!hasRealChange) {
        return currentNodes;
      }
      return updatedNodes;
    });
  }, [initialNodes]);

  useEffect(() => {
    setEdges((currentEdges) => {
      const currentMap = new Map(currentEdges.map((e) => [e.id, e]));
      let hasRealChange = currentEdges.length !== initialEdges.length;

      const updatedEdges = initialEdges.map((edge) => {
        const existing = currentMap.get(edge.id);
        const flowEdge = toFlowEdge(edge);
        if (!existing) {
          hasRealChange = true;
          return flowEdge;
        }

        if (existing.label !== edge.label) {
          hasRealChange = true;
        }

        return {
          ...existing,
          ...flowEdge,
          label: edge.label,
          data: { ...existing.data, ...flowEdge.data, label: edge.label },
        };
      });

      if (!hasRealChange) {
        return currentEdges;
      }
      return updatedEdges;
    });
  }, [initialEdges]);

  // Keyboard shortcut listener: Space for pan, 'F' for fit-to-content, Escape for clearing selection, Delete/Backspace for removal
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (isTextInput(document.activeElement)) return;

      const isMac = typeof navigator !== 'undefined' && /Mac|iPod|iPhone|iPad/.test(navigator.platform);
      const isMod = isMac ? event.metaKey : event.ctrlKey;
      if (isMod && !event.shiftKey && (event.key === 'z' || event.key === 'Z')) {
        event.preventDefault();
        void handleUndo();
      } else if (
        (isMod && event.shiftKey && (event.key === 'z' || event.key === 'Z')) ||
        (!isMac && event.ctrlKey && (event.key === 'y' || event.key === 'Y'))
      ) {
        event.preventDefault();
        void handleRedo();
      } else if (isMod && !event.shiftKey && (event.key === 'c' || event.key === 'C')) {
        event.preventDefault();
        handleCopySelection();
      } else if (isMod && !event.shiftKey && (event.key === 'v' || event.key === 'V')) {
        event.preventDefault();
        void handlePasteSelection(mouseCanvasPosRef.current ?? undefined);
      } else if (isMod && !event.shiftKey && (event.key === 'd' || event.key === 'D')) {
        event.preventDefault();
        void handleDuplicateSelection({ x: 30, y: 30 });
      } else if (event.code === 'Space' && !event.repeat) {
        useCanvasStore.getState().setIsSpacePanning(true);
      } else if (event.shiftKey && (event.key === 'f' || event.key === 'F')) {
        event.preventDefault();
        handleToggleFullscreen();
      } else if (event.altKey && (event.key === 'f' || event.key === 'F')) {
        event.preventDefault();
        useCanvasStore.getState().toggleFocusMode();
      } else if (!event.shiftKey && !event.altKey && !isMod && (event.key === 'f' || event.key === 'F')) {
        event.preventDefault();
        reactFlow.fitView({ padding: 0.2, duration: 250 });
      } else if (!event.shiftKey && !event.altKey && !isMod && (event.key === 'm' || event.key === 'M')) {
        event.preventDefault();
        useCanvasStore.getState().toggleMinimap();
      } else if (
        (event.key === 'Backspace' || event.key === 'Delete') &&
        (useCanvasStore.getState().selectedNodeIds.length > 0 ||
          useCanvasStore.getState().selectedEdgeIds.length > 0)
      ) {
        event.preventDefault();
        void handleDeleteSelected();
      } else if (event.code === 'Escape') {
        event.preventDefault();
        const hasSelection =
          useCanvasStore.getState().selectedNodeIds.length > 0 ||
          useCanvasStore.getState().selectedEdgeIds.length > 0;
        if (hasSelection) {
          useCanvasStore.getState().clearSelection();
          setNodes((nds) => nds.map((n) => ({ ...n, selected: false })));
          setEdges((eds) => eds.map((e) => ({ ...e, selected: false })));
          if (onNodeSelect) {
            onNodeSelect(null);
          }
          if (onEdgeSelect) {
            onEdgeSelect(null);
          }
        } else if (useCanvasStore.getState().isFocusMode) {
          useCanvasStore.getState().setIsFocusMode(false);
        }
      }
    };

    const handleKeyUp = (event: KeyboardEvent) => {
      if (event.code === 'Space') {
        useCanvasStore.getState().setIsSpacePanning(false);
      }
    };

    const handleCopyEvent = () => handleCopySelection();
    const handlePasteEvent = (e: Event) => {
      const customEvent = e as CustomEvent<{ position?: { x: number; y: number } }>;
      void handlePasteSelection(customEvent.detail?.position ?? mouseCanvasPosRef.current ?? undefined);
    };
    const handleDuplicateEvent = (e: Event) => {
      const customEvent = e as CustomEvent<{ offset?: { x: number; y: number } }>;
      void handleDuplicateSelection(customEvent.detail?.offset ?? { x: 30, y: 30 });
    };
    const handleDuplicateEdgeEvent = (e: Event) => {
      const customEvent = e as CustomEvent<{ edgeId: string }>;
      const edgeId = customEvent.detail?.edgeId;
      if (!edgeId) return;
      const targetEdge = edgesRef.current.find((edge) => edge.id === edgeId);
      if (targetEdge) {
        void handleContextDuplicateEdge(targetEdge);
      }
    };
    const handleCenterNodeEvent = (e: Event) => {
      const customEvent = e as CustomEvent<{ nodeId: string }>;
      const nodeId = customEvent.detail?.nodeId;
      if (!nodeId) return;

      setNodes((nds) =>
        nds.map((n) => ({
          ...n,
          selected: n.id === nodeId,
        })),
      );
      useCanvasStore.getState().setSelectedNodes([nodeId]);
      if (onNodeSelect) {
        onNodeSelect(nodeId);
      }

      const target = reactFlow.getNode(nodeId);
      if (target) {
        reactFlow.setCenter(
          target.position.x + (target.measured?.width ?? 180) / 2,
          target.position.y + (target.measured?.height ?? 80) / 2,
          { zoom: 1.2, duration: 400 },
        );
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('canvas:copy-selection', handleCopyEvent);
    window.addEventListener('canvas:paste-selection', handlePasteEvent);
    window.addEventListener('canvas:duplicate-selection', handleDuplicateEvent);
    window.addEventListener('canvas:duplicate-edge', handleDuplicateEdgeEvent);
    window.addEventListener('canvas:center-node', handleCenterNodeEvent);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('canvas:copy-selection', handleCopyEvent);
      window.removeEventListener('canvas:paste-selection', handlePasteEvent);
      window.removeEventListener('canvas:duplicate-selection', handleDuplicateEvent);
      window.removeEventListener('canvas:duplicate-edge', handleDuplicateEdgeEvent);
      window.removeEventListener('canvas:center-node', handleCenterNodeEvent);
    };
  }, [
    reactFlow,
    onNodeSelect,
    handleUndo,
    handleRedo,
    handleCopySelection,
    handlePasteSelection,
    handleDuplicateSelection,
    handleToggleFullscreen,
    handleDeleteSelected,
  ]);

  const onNodesChange = useCallback(
    (changes: NodeChange[]) => {
      // Filter out pure internal select events; allow dimensions, position, remove, etc.
      const relevantChanges = changes.filter((c) => c.type !== 'select');
      if (relevantChanges.length === 0) return;

      setNodes((nds) => {
        const nextNodes = applyNodeChanges(relevantChanges, nds);
        const hasDimensionsChange = relevantChanges.some(
          (c) => c.type === 'dimensions' && c.dimensions,
        );
        if (!hasDimensionsChange) return nextNodes;

        return nextNodes.map((n) => {
          const dimChange = relevantChanges.find(
            (c) => c.type === 'dimensions' && c.id === n.id,
          ) as Extract<NodeChange, { type: 'dimensions' }> | undefined;

          if (
            dimChange?.dimensions &&
            Number.isFinite(dimChange.dimensions.width) &&
            Number.isFinite(dimChange.dimensions.height)
          ) {
            const dynamicDims = calculateDynamicNodeDimensions(n.data, n.type);
            const w = Math.max(Math.round(dimChange.dimensions.width), dynamicDims.minWidth);
            const h = Math.max(Math.round(dimChange.dimensions.height), dynamicDims.minHeight);
            const currentStyle = (n as Node).style || {};
            if (
              n.width === w &&
              n.height === h &&
              currentStyle.width === `${w}px` &&
              currentStyle.height === `${h}px`
            ) {
              return n;
            }
            return {
              ...n,
              width: w,
              height: h,
              style: {
                ...currentStyle,
                width: `${w}px`,
                height: `${h}px`,
                minWidth: `${dynamicDims.minWidth}px`,
                minHeight: `${dynamicDims.minHeight}px`,
              },
            };
          }
          return n;
        });
      });

      if (onNodeResizeStop) {
        for (const change of relevantChanges) {
          if (change.type === 'dimensions' && change.resizing === false && change.dimensions) {
            if (
              Number.isFinite(change.dimensions.width) &&
              Number.isFinite(change.dimensions.height)
            ) {
              const targetNode = reactFlow.getNode(change.id);
              const dynamicDims = calculateDynamicNodeDimensions(targetNode?.data, targetNode?.type);
              const clampedW = Math.max(Math.round(change.dimensions.width), dynamicDims.minWidth);
              const clampedH = Math.max(Math.round(change.dimensions.height), dynamicDims.minHeight);
              const pos =
                targetNode &&
                Number.isFinite(targetNode.position.x) &&
                Number.isFinite(targetNode.position.y)
                  ? { x: targetNode.position.x, y: targetNode.position.y }
                  : undefined;
              onNodeResizeStop(
                change.id,
                {
                  width: clampedW,
                  height: clampedH,
                },
                pos,
              );
            }
          }
        }
      }
    },
    [reactFlow, onNodeResizeStop],
  );

  const onEdgesChange = useCallback((changes: EdgeChange[]) => {
    setEdges((eds) => applyEdgeChanges(changes, eds));
  }, []);

  const onSelectionChange = useCallback(
    ({ nodes: selectedNodes, edges: selectedEdges }: OnSelectionChangeParams) => {
      const nextNodeIds = selectedNodes.map((n) => n.id);
      const nextEdgeIds = selectedEdges.map((e) => e.id);

      // Prevent dropping selection if the user is currently editing an input or textarea
      if (nextNodeIds.length === 0 && nextEdgeIds.length === 0 && isTextInput(document.activeElement)) {
        return;
      }

      // If selection is controlled by parent props, do not allow internal unselection sweeps
      // to deselect the active node (pane clicks handle deselection cleanly via onPaneClick).
      if (propSelectedNodeIdsRef.current !== undefined && nextNodeIds.length === 0 && nextEdgeIds.length === 0) {
        return;
      }

      const curNodes = selectedNodeIdsRef.current;
      const curEdges = propSelectedEdgeIdsRef.current ?? useCanvasStore.getState().selectedEdgeIds;
      const nodesChanged = curNodes.length !== nextNodeIds.length || curNodes.some((id, i) => id !== nextNodeIds[i]);
      const edgesChanged = curEdges.length !== nextEdgeIds.length || curEdges.some((id, i) => id !== nextEdgeIds[i]);

      if (nodesChanged && nextNodeIds.length > 0) {
        useCanvasStore.getState().setSelectedNodes(nextNodeIds);
        if (onNodeSelectRef.current) {
          onNodeSelectRef.current(nextNodeIds[0] ?? null);
        }
      }
      if (edgesChanged && nextEdgeIds.length > 0) {
        useCanvasStore.getState().setSelectedEdges(nextEdgeIds);
        if (onEdgeSelectRef.current) {
          onEdgeSelectRef.current(nextEdgeIds[0] ?? null);
        }
      }
    },
    []
  );

  const handleNodeClick = useCallback(
    (event: React.MouseEvent, node: Node) => {
      setContextMenu(null);
      if (event.shiftKey || event.metaKey || event.ctrlKey) {
        const current = selectedNodeIdsRef.current;
        const next = current.includes(node.id)
          ? current.filter((id) => id !== node.id)
          : [...current, node.id];
        useCanvasStore.getState().setSelectedNodes(next);
        onNodeSelectRef.current?.(next[0] ?? null);
        return;
      }
      useCanvasStore.getState().setSelectedNodes([node.id]);
      useCanvasStore.getState().setSelectedEdges([]);
      if (onNodeSelectRef.current) {
        onNodeSelectRef.current(node.id);
      }
      if (onEdgeSelectRef.current) {
        onEdgeSelectRef.current(null);
      }
    },
    []
  );

  const handleEdgeClick = useCallback(
    (_event: React.MouseEvent, edge: Edge) => {
      setContextMenu(null);
      useCanvasStore.getState().setSelectedEdges([edge.id]);
      useCanvasStore.getState().setSelectedNodes([]);
      if (onEdgeSelectRef.current) {
        onEdgeSelectRef.current(edge.id);
      }
      if (onNodeSelectRef.current) {
        onNodeSelectRef.current(null);
      }
    },
    []
  );

  const onMoveEnd = useCallback((_event: unknown, viewport: Viewport) => {
    useCanvasStore.getState().setViewport({
      x: viewport.x,
      y: viewport.y,
      zoom: viewport.zoom,
    });
  }, []);

  const onNodeMouseEnter = useCallback((_event: React.MouseEvent, node: Node) => {
    useCanvasStore.getState().setHoveredNode(node.id);
  }, []);

  const onNodeMouseLeave = useCallback(() => {
    useCanvasStore.getState().setHoveredNode(null);
  }, []);

  const handleZoomIn = () => {
    reactFlow.zoomIn({ duration: 200 });
  };

  const handleZoomOut = () => {
    reactFlow.zoomOut({ duration: 200 });
  };

  const handleFitView = () => {
    reactFlow.fitView({ padding: 0.2, duration: 250 });
  };

  const handleResetZoom = () => {
    reactFlow.zoomTo(DEFAULT_ZOOM, { duration: 200 });
  };

  const onPaneClick = useCallback(() => {
    useCanvasStore.getState().clearSelection();
    setNodes((nds) => nds.map((n) => ({ ...n, selected: false })));
    setEdges((eds) => eds.map((e) => ({ ...e, selected: false })));
    if (onNodeSelectRef.current) {
      onNodeSelectRef.current(null);
    }
    if (onEdgeSelectRef.current) {
      onEdgeSelectRef.current(null);
    }
  }, []);

  return (
    <div
      ref={containerRef}
      data-testid="infinite-canvas-container"
      className={`w-full h-full relative bg-slate-950 select-none ${
        isSpacePanning ? 'cursor-grab active:cursor-grabbing' : ''
      } ${className}`}
      onMouseMove={(e) => {
        try {
          mouseCanvasPosRef.current = reactFlow.screenToFlowPosition({
            x: e.clientX,
            y: e.clientY,
          });
        } catch {
          // ignore in tests or mock environments
        }
      }}
    >
      {/* Node position indicators for SSR verification & inspection */}
      <div data-testid="canvas-nodes-data" className="hidden" aria-hidden="true">
        {nodes.map((node) => (
          <div
            key={node.id}
            data-testid={`node-pos-${node.id}`}
            data-x={node.position.x}
            data-y={node.position.y}
          >
            {node.id}: ({node.position.x}, {node.position.y})
          </div>
        ))}
      </div>

      <ReactFlow
        nodes={displayedNodes}
        edges={displayedEdges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        defaultEdgeOptions={DEFAULT_EDGE_OPTIONS}
        nodesDraggable={true}
        elementsSelectable={true}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        onConnectStart={onConnectStart}
        onConnectEnd={onConnectEnd}
        onReconnect={onReconnect}
        edgesReconnectable={true}
        onNodeClick={handleNodeClick}
        onEdgeClick={handleEdgeClick}
        onNodeDoubleClick={handleNodeDoubleClick}
        onEdgeDoubleClick={handleEdgeDoubleClick}
        onNodeContextMenu={handleNodeContextMenu}
        onEdgeContextMenu={handleEdgeContextMenu}
        onPaneContextMenu={handlePaneContextMenu}
        onSelectionChange={onSelectionChange}
        onPaneClick={() => {
          onPaneClick();
          setEditingNodeId(null);
          setEditingEdgeId(null);
          setContextMenu(null);
        }}
        onMoveEnd={onMoveEnd}
        onNodeMouseEnter={onNodeMouseEnter}
        onNodeMouseLeave={onNodeMouseLeave}
        onNodeDragStart={handleNodeDragStart}
        onNodeDragStop={handleNodeDragStop}
        onSelectionDragStop={handleSelectionDragStop}
        selectionMode={'partial' as SelectionMode}
        selectionKeyCode="Shift"
        multiSelectionKeyCode={['Shift', 'Meta', 'Control']}
        selectionOnDrag={!isSpacePanning && isBoxSelectMode}
        panOnDrag={isSpacePanning ? true : [1, 2]}
        minZoom={MIN_ZOOM}
        maxZoom={MAX_ZOOM}
        panActivationKeyCode="Space"
        zoomOnScroll
        zoomOnPinch
        panOnScroll={false}
        fitView
      >
        <Background color="#334155" gap={20} size={1} />
        {typeof window !== 'undefined' && <Controls className="!hidden" />}
        {isMinimapVisible && (
          <div data-testid="minimap">
            <MiniMap
              position="bottom-right"
              className="bg-slate-900 border border-slate-800 rounded shadow-md hidden sm:block"
              nodeColor={getMiniMapNodeColor}
              nodeStrokeWidth={2}
              maskColor="rgba(15, 23, 42, 0.7)"
              pannable
              zoomable
            />
          </div>
        )}

        {/* Top-Center Shape Palette & Inserter Toolbar */}
        {showPalette && (
          <Panel position="top-center" className="m-3">
            <ShapePalette
              onAddShape={handleAddNode}
              onOpenTemplates={showTemplatePicker ? () => setIsTemplatePickerOpen(true) : undefined}
              onDeleteSelected={handleDeleteSelected}
              hasSelection={totalSelected > 0}
              disabled={isMutatingGraph}
            />
          </Panel>
        )}

        {/* Active Mode & Selection Indicators */}
        {(isSpacePanning || isFocusMode || totalSelected > 0) ? (
          <Panel position="top-left" className="!mx-3 !mt-14">
            <div
              data-testid="canvas-status-badge"
              className="flex items-center gap-2 px-2.5 py-1.5 rounded-md bg-slate-900/90 border border-slate-700/80 shadow-md backdrop-blur-sm text-xs font-mono text-slate-300"
            >
              {isSpacePanning && (
                <span
                  data-testid="pan-mode-indicator"
                  className="px-1.5 py-0.5 rounded bg-blue-500/20 text-blue-300 border border-blue-500/40 text-[10px]"
                >
                  PAN MODE (SPACE)
                </span>
              )}
              {isFocusMode && (
                <span
                  data-testid="focus-mode-badge"
                  className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/40 text-[10px]"
                >
                  FOCUS MODE {selectedNodeIds.length > 0 ? `(${selectedNodeIds.length} ISOLATED)` : '(SELECT TO ISOLATE)'}
                </span>
              )}
              {totalSelected > 1 && (
                <span
                  data-testid="multi-selection-badge"
                  className="px-1.5 py-0.5 rounded bg-violet-500/20 text-violet-300 border border-violet-500/40 text-[10px]"
                >
                  MULTI-SELECT ({selectedNodeIds.length} OBJECTS)
                </span>
              )}
              {totalSelected === 1 && (
                <span
                  data-testid="selection-badge"
                  className="px-1.5 py-0.5 rounded bg-blue-500/20 text-blue-300 border border-blue-500/40 text-[10px]"
                >
                  1 SELECTED (ESC TO CLEAR)
                </span>
              )}
            </div>
          </Panel>
        ) : (
          <div data-testid="canvas-status-badge" className="hidden" aria-hidden="true" />
        )}

        {/* Bottom-Right Unified Pan & Zoom Controls Toolbar (F141) */}
        <Panel position="bottom-right" className="m-2 sm:m-3">
          <div
            data-testid="pan-zoom-toolbar"
            className="flex flex-wrap sm:flex-nowrap items-center gap-1 p-1 rounded-md bg-slate-900/90 border border-slate-700/80 shadow-md backdrop-blur-sm text-xs text-slate-200 max-w-[calc(100vw-110px)] sm:max-w-none"
          >
            <button
              type="button"
              data-testid="zoom-out-btn"
              onClick={handleZoomOut}
              className="w-7 h-7 flex items-center justify-center rounded hover:bg-slate-800 text-slate-300 hover:text-white transition-colors"
              title="Zoom Out (-)"
            >
              −
            </button>
            <button
              type="button"
              data-testid="reset-zoom-btn"
              onClick={handleResetZoom}
              className="px-2 h-7 flex items-center justify-center rounded hover:bg-slate-800 font-mono text-xs text-slate-300 hover:text-white transition-colors"
              title="Reset Zoom to 100%"
            >
              {Math.round(currentZoom * 100)}%
            </button>
            <button
              type="button"
              data-testid="zoom-in-btn"
              onClick={handleZoomIn}
              className="w-7 h-7 flex items-center justify-center rounded hover:bg-slate-800 text-slate-300 hover:text-white transition-colors"
              title="Zoom In (+)"
            >
              +
            </button>
            <input
              type="range"
              data-testid="zoom-slider"
              min="0.2"
              max="2"
              step="0.05"
              value={currentZoom}
              onChange={(e) => {
                const nextZoom = parseFloat(e.target.value);
                reactFlow.zoomTo(nextZoom, { duration: 50 });
              }}
              className="w-16 h-1 bg-white/[0.1] rounded-lg appearance-none cursor-pointer accent-[#2BB5E8] mx-1 hidden sm:block"
              title={`Zoom: ${Math.round(currentZoom * 100)}%`}
            />
            <div className="w-px h-4 bg-slate-700 mx-0.5" />
            <button
              type="button"
              data-testid="undo-btn"
              onClick={handleUndo}
              disabled={!canUndo || isMutatingGraph}
              className="w-7 h-7 flex items-center justify-center rounded hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed text-slate-300 hover:text-white transition-colors"
              title="Undo (Cmd+Z)"
            >
              ↶
            </button>
            <button
              type="button"
              data-testid="redo-btn"
              onClick={handleRedo}
              disabled={!canRedo || isMutatingGraph}
              className="w-7 h-7 flex items-center justify-center rounded hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed text-slate-300 hover:text-white transition-colors"
              title="Redo (Cmd+Shift+Z)"
            >
              ↷
            </button>
            <div className="w-px h-4 bg-slate-700 mx-0.5" />
            <button
              type="button"
              data-testid="fit-view-btn"
              onClick={handleFitView}
              className="px-2 h-7 flex items-center justify-center rounded bg-slate-800 hover:bg-slate-700 text-slate-200 hover:text-white font-medium transition-colors"
              title="Fit to content (F)"
            >
              Fit (F)
            </button>
            <div className="w-px h-4 bg-slate-700 mx-0.5" />
            <button
              type="button"
              data-testid="box-select-btn"
              onClick={() => useCanvasStore.getState().toggleBoxSelectMode()}
              className={`px-2 h-7 flex items-center justify-center rounded text-[11px] font-medium transition-colors ${
                isBoxSelectMode
                  ? 'bg-violet-600 hover:bg-violet-700 text-white border border-violet-500'
                  : 'bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white'
              }`}
              title="Toggle Box Select (drag to marquee-select objects)"
            >
              {isBoxSelectMode ? '✦ BOX SELECT' : '⬚ Box Select'}
            </button>
            <div className="w-px h-4 bg-slate-700 mx-0.5" />
            <button
              type="button"
              data-testid="focus-mode-btn"
              onClick={() => useCanvasStore.getState().toggleFocusMode()}
              className={`px-2 h-7 flex items-center justify-center rounded text-[11px] font-medium transition-colors ${
                isFocusMode
                  ? 'bg-amber-600 hover:bg-amber-700 text-white border border-amber-500'
                  : 'bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white'
              }`}
              title="Toggle Focus Mode (Alt+F) — isolates selected objects"
            >
              {isFocusMode ? '🎯 Focused' : '🎯 Focus'}
            </button>
            <button
              type="button"
              data-testid="toggle-minimap-btn"
              onClick={() => useCanvasStore.getState().toggleMinimap()}
              className={`px-2 h-7 flex items-center justify-center rounded text-[11px] font-medium transition-colors ${
                isMinimapVisible
                  ? 'bg-slate-800 hover:bg-slate-700 text-slate-200'
                  : 'bg-slate-800/50 hover:bg-slate-700 text-slate-500 hover:text-slate-300 line-through'
              }`}
              title="Toggle Minimap (M)"
            >
              🗺 Map
            </button>
            <button
              type="button"
              data-testid="fullscreen-btn"
              onClick={handleToggleFullscreen}
              className={`w-7 h-7 flex items-center justify-center rounded hover:bg-slate-800 text-slate-300 hover:text-white transition-colors ${
                isFullscreen ? 'text-blue-400 bg-slate-800' : ''
              }`}
              title={isFullscreen ? 'Exit Fullscreen (Shift+F)' : 'Fullscreen (Shift+F)'}
            >
              {isFullscreen ? '⤓' : '⤢'}
            </button>
            {totalSelected > 0 && (
              <>
                <div className="w-px h-4 bg-slate-700 mx-0.5" />
                <button
                  type="button"
                  data-testid="clear-selection-btn"
                  onClick={onPaneClick}
                  className="px-2 h-7 flex items-center justify-center rounded bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition-colors text-[11px]"
                  title="Deselect All (Esc)"
                >
                  Clear ({totalSelected})
                </button>
              </>
            )}
          </div>
        </Panel>

        {/* Bottom-Center Alignment Toolbar — shown for multi-selection (F014) */}
        {selectedNodeIds.length > 1 && (
          <Panel position="bottom-center" className="!mb-32">
            <AlignmentToolbar
              onAlign={handleAlign}
              onDistribute={handleDistribute}
              canDistribute={selectedNodeIds.length >= 3}
              disabled={isMutatingGraph}
              snapEnabled={isSnapToGridEnabled}
              onToggleSnap={() => useCanvasStore.getState().toggleSnapToGrid()}
            />
          </Panel>
        )}

        {/* Bottom-Left Auto-Layout Menu — dedicated corner, whole-graph (F015, F141) */}
        {nodes.length > 1 && (
          <Panel position="bottom-left" className="!ml-16 !mb-32">
            <LayoutMenu
              engines={listLayoutEngines()}
              onApply={handleApplyLayout}
              disabled={isMutatingGraph}
            />
          </Panel>
        )}
      </ReactFlow>

      {/* Canvas Context Menu (F138) */}
      <CanvasContextMenu
        menu={contextMenu}
        onClose={() => setContextMenu(null)}
        onRenameNode={handleContextRenameNode}
        onDuplicateNode={handleContextDuplicateNode}
        onDeleteNode={handleContextDeleteNode}
        onAddConnection={handleContextAddConnection}
        onAddToView={handleContextAddToView}
        onDrillIn={handleContextDrillIn}
        onEditEdgeLabel={handleContextEditEdgeLabel}
        onReverseEdge={handleContextReverseEdge}
        onDuplicateEdge={handleContextDuplicateEdge}
        onDeleteEdge={handleContextDeleteEdge}
        onAddObject={handleContextAddObject}
        onPaste={handleContextPaste}
        onSelectAll={handleContextSelectAll}
        onFitView={handleContextFitView}
        onAutoLayout={handleContextAutoLayout}
        canPaste={Boolean(getCanvasClipboard()?.nodes.length || clipboardNode || selectedNodeIds.length > 0)}
      />

      {/* Template Picker Modal Overlay */}
      {isTemplatePickerOpen && (
        <div
          data-testid="template-modal-overlay"
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setIsTemplatePickerOpen(false)}
        >
          <div
            className="w-full max-w-2xl max-h-[85vh] h-[600px] relative"
            onClick={(e) => e.stopPropagation()}
          >
            <TemplatePanel
              onSelectTemplate={handleSelectTemplate}
              onClose={() => setIsTemplatePickerOpen(false)}
            />
          </div>
        </div>
      )}
      {/* Interactive Quick-Connect Popover matching IcePanel */}
      {quickConnectPopover?.isOpen && (
        <QuickConnectPopover
          isOpen={quickConnectPopover.isOpen}
          position={quickConnectPopover.screenPosition}
          sourceNodeId={quickConnectPopover.sourceNodeId}
          existingObjects={availableExistingObjects}
          onSelectNewObject={handleQuickConnectSelectNew}
          onSelectExistingObject={handleQuickConnectSelectExisting}
          onClose={() => setQuickConnectPopover(null)}
        />
      )}
    </div>
  );
}

/**
 * Interactive infinite canvas powered by React Flow (ADR-0002).
 * Wrapped in ReactFlowProvider to enable full viewport/zoom control.
 */
export function InfiniteCanvas(props: InfiniteCanvasProps): JSX.Element {
  return (
    <ReactFlowProvider>
      <InfiniteCanvasContent {...props} />
    </ReactFlowProvider>
  );
}

export default InfiniteCanvas;
