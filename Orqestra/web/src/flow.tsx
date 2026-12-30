import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  Background, Controls, Handle, MiniMap, Position, ReactFlow, ReactFlowProvider, getNodesBounds,
  getViewportForBounds, useReactFlow
} from '@xyflow/react';
import type { Connection, Node, NodeProps, OnNodesChange, XYPosition } from '@xyflow/react';
import { Box, Clock3, GitMerge, Globe2, ListFilter, SlidersHorizontal, Terminal, Zap } from 'lucide-react';
import '@xyflow/react/dist/style.css';
import './flow.css';
import { arrange } from './graph.mjs';

type Step = { id: string; type: string; depends_on?: string[]; when?: { branch: string; path: string } };
type GraphNode = Node<{ label: string; kind: string }, 'orqestra'>;
type Props = { steps: Step[]; trigger?: string; states?: Record<string, string>; selected?: string;
  onSelect?: (id: string) => void; onConnect?: (source: string, target: string) => void;
  onDisconnect?: (source: string, target: string) => void; editable?: boolean; compact?: boolean;
  layoutPoints?: Array<XYPosition & { id: string }>;
  snap?: boolean;
  onLayoutChange?: (points: Array<XYPosition & { id: string }>) => void };

const icons = { manual: Zap, cron: Clock3, log: Terminal, http: Globe2, collect: GitMerge,
  'select-fields': ListFilter, 'workflow-inputs': SlidersHorizontal, branch: GitMerge };
const kickoff = '$trigger';
const cardSize = { width: 174, height: 56 };
const emptyStates: Record<string,string> = {};
const StepStates = createContext(emptyStates);

function Card({ id, data, selected }: NodeProps<GraphNode>) {
  const Icon = icons[data.kind as keyof typeof icons] || Box;
  const states = useContext(StepStates);
  const state = Object.hasOwn(states,id) ? states[id] : undefined;
  const label = state ? `${data.kind} · ${state}` : data.kind;
  return <div className={'flow-card' + (selected ? ' selected' : '')} data-status={state || 'idle'}>
    {!['manual', 'cron'].includes(data.kind) && <Handle type="target" position={Position.Left} />}
    <span className={'flow-glyph ' + data.kind}><Icon size={17} /></span>
    <span className="flow-label"><strong>{data.label}</strong><small title={label}>{label}</small></span>
    <Handle type="source" position={Position.Right} />
  </div>;
}
const nodeTypes = { orqestra: Card };
function Canvas({ steps, trigger = 'manual', states = emptyStates, selected, onSelect, onConnect, onDisconnect,
  editable = true, compact = false, layoutPoints = [], onLayoutChange, snap = false }: Props) {
  const [positions, setPositions] = useState<Record<string, XYPosition>>(() =>
    Object.fromEntries(layoutPoints.map(({ id,x,y }) => [id,{ x,y }])));
  const lastPositions = useRef(positions);
  const canvas = useRef<HTMLDivElement>(null);
  const { setViewport, viewportInitialized } = useReactFlow();
  const layout = useMemo(() => {
    const list: GraphNode[] = [{ id: kickoff, type:'orqestra', position: { x: 0, y: 0 },
      ...cardSize, data: { label: trigger === 'cron' ? 'Cron trigger' : 'Manual trigger', kind: trigger }, draggable: false }];
    for (const [column, group] of (arrange(steps) as Step[][]).entries()) {
      for (const [index, step] of group.entries()) list.push({
        id:step.id, type:'orqestra', ...cardSize, position: { x: (column + 1) * 224, y: (index - (group.length - 1) / 2) * 104 },
        data: { label:step.id, kind:step.type }
      });
    }
    return list;
  }, [steps, trigger]);
  const nodes: GraphNode[] = useMemo(() => layout.map(node => ({ ...node,
    position: Object.hasOwn(positions,node.id) ? positions[node.id] : node.position, selected: selected === node.id
  })), [layout,positions,selected]);
  const edges = useMemo(() => steps.flatMap(step => (step.depends_on?.length ? step.depends_on : [kickoff]).map(source => ({
    id: JSON.stringify([source,step.id]), source, target: step.id, animated: states[step.id] === 'running',
    label: step.when?.branch === source ? step.when?.path : undefined,
    className: [states[step.id] === 'running' && 'active-edge', (source === selected || step.id === selected) && 'related-edge'].filter(Boolean).join(' ')
  }))), [steps, states, selected]);
  const fit = useCallback(() => {
    if (!viewportInitialized || !canvas.current) return;
    const { clientWidth: width, clientHeight: height } = canvas.current;
    if (!width || !height) return;
    const placed = lastPositions.current;
    const bounds = getNodesBounds(layout.map(node => ({ ...node, position: Object.hasOwn(placed,node.id) ? placed[node.id] : node.position })));
    const inset = Math.min(16, width / 8, height / 8);
    const viewport = getViewportForBounds(bounds, width - inset * 2, height - inset * 2, 0.05, 1.15, 0.16);
    void setViewport({ ...viewport, x: viewport.x + inset, y: viewport.y + inset });
  }, [setViewport, viewportInitialized, layout]);
  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(fit);
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [fit]);
  function connect({ source,target }: Connection) {
    if (source && target && source !== kickoff && target !== kickoff) onConnect?.(source,target);
  }
  const commitPositions = () => onLayoutChange?.(Object.entries(lastPositions.current).map(([id,point]) => ({
    id, x: Math.max(-50000,Math.min(50000,Math.round(point.x))),
    y: Math.max(-50000,Math.min(50000,Math.round(point.y)))
  })));
  const move: OnNodesChange<GraphNode> = changes => {
    const changesInPosition = changes.getByType('position');
    const moved = changesInPosition.flatMap(change => change.position && change.id !== kickoff ?
      [[change.id, change.position] as const] : []);
    if (moved.length) {
      lastPositions.current = { ...lastPositions.current, ...Object.fromEntries(moved) };
      setPositions(lastPositions.current);
    }
    if (moved.length && changesInPosition.some(change => change.dragging === undefined)) commitPositions();
  };
  return <div className={'flow-canvas' + (compact ? ' compact' : '')} ref={canvas}>
    <div className="flow-frame"><StepStates.Provider value={states}><ReactFlow nodes={nodes} edges={edges} nodeTypes={nodeTypes} onNodesChange={move} onConnect={connect}
      onNodeClick={(_, node) => { if (node.id !== kickoff) onSelect?.(node.id); }}
      onNodeDragStop={(_,node,dragged)=>{
        const moved = (dragged.length ? dragged : [node]).filter(item=>item.id!==kickoff);
        lastPositions.current = { ...lastPositions.current, ...Object.fromEntries(moved.map(item=>[item.id,item.position])) };
        setPositions(lastPositions.current);
        commitPositions();
      }}
      onEdgeDoubleClick={(_, edge) => { if (edge.source !== kickoff) onDisconnect?.(edge.source, edge.target); }}
      nodesDraggable={editable} nodesConnectable={editable && Boolean(onConnect)} deleteKeyCode={null}
      snapToGrid={snap} snapGrid={[16,16]}
      isValidConnection={({source,target})=>source!==target && source!==kickoff && target!==kickoff}
      minZoom={0.05} maxZoom={2}
      proOptions={{ hideAttribution: true }}>
      <Background color="var(--border)" gap={19} size={1.4}/>
      {!compact && <><Controls showInteractive={false}/><MiniMap pannable zoomable width={136} height={88}
        nodeColor="var(--accent-2)" maskColor="var(--accent-wash)"/></>}
    </ReactFlow></StepStates.Provider></div>
    {!compact && <button type="button" className="flow-layout p-button" onClick={() => {
      lastPositions.current = {};
      setPositions({});
      onLayoutChange?.([]);
      fit();
    }}>Auto-layout</button>}
  </div>;
}
export default function Flow(props: Props) {
  return <ReactFlowProvider><Canvas {...props}/></ReactFlowProvider>;
}
