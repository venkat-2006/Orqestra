import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Background, Controls, Handle, MiniMap, Position, ReactFlow, ReactFlowProvider, useNodesInitialized, useReactFlow
} from '@xyflow/react';
import type { Connection, Node, NodeProps, OnNodesChange, XYPosition } from '@xyflow/react';
import { Box, Clock3, GitMerge, Globe2, Terminal, Zap } from 'lucide-react';
import '@xyflow/react/dist/style.css';
import './flow.css';
import { arrange } from './graph.mjs';

type Step = { id: string; type: string; depends_on?: string[] };
type GraphNode = Node<{ label: string; kind: string; state?: string }, 'orqestra'>;
type Props = { steps: Step[]; trigger?: string; states?: Record<string, string>; selected?: string;
  onSelect?: (id: string) => void; onConnect?: (source: string, target: string) => void;
  onDisconnect?: (source: string, target: string) => void; editable?: boolean; compact?: boolean };

const icons = { manual: Zap, cron: Clock3, log: Terminal, http: Globe2, collect: GitMerge };
const kickoff = '$trigger';
function Card({ data, selected }: NodeProps<GraphNode>) {
  const Icon = icons[data.kind as keyof typeof icons] || Box;
  return <div className={'flow-card' + (selected ? ' selected' : '')} data-status={data.state || 'idle'}>
    {!['manual', 'cron'].includes(data.kind) && <Handle type="target" position={Position.Left} />}
    <span className={'flow-glyph ' + data.kind}><Icon size={17} /></span>
    <span className="flow-label"><strong>{data.label}</strong><small>{data.kind}{data.state ? ' · ' + data.state : ''}</small></span>
    <Handle type="source" position={Position.Right} />
  </div>;
}
const nodeTypes = { orqestra: Card };
const emptyStates: Record<string,string> = {};
function Canvas({ steps, trigger = 'manual', states = emptyStates, selected, onSelect, onConnect, onDisconnect,
  editable = true, compact = false }: Props) {
  const [positions, setPositions] = useState<Record<string, XYPosition>>({});
  const canvas = useRef<HTMLDivElement>(null);
  const initialized = useNodesInitialized();
  const { fitView } = useReactFlow();
  const layout = useMemo(() => {
    const list: GraphNode[] = [{ id: kickoff, type:'orqestra', position: { x: 0, y: 0 },
      data: { label: trigger === 'cron' ? 'Cron trigger' : 'Manual trigger', kind: trigger }, draggable: false }];
    for (const [column, group] of (arrange(steps) as Step[][]).entries()) {
      for (const [index, step] of group.entries()) list.push({
        id:step.id, type:'orqestra', position: { x: (column + 1) * 224, y: (index - (group.length - 1) / 2) * 104 },
        data: { label:step.id, kind:step.type }
      });
    }
    return list;
  }, [steps, trigger]);
  const nodes: GraphNode[] = layout.map(node => ({ ...node, position: positions[node.id] ?? node.position, selected: selected === node.id,
    data:{ ...node.data, state: states[node.id] } }));
  const edges = steps.flatMap(step => (step.depends_on?.length ? step.depends_on : [kickoff]).map(source => ({
    id: JSON.stringify([source,step.id]), source, target: step.id, animated: states[step.id] === 'running',
    className: states[step.id] === 'running' ? 'active-edge' : ''
  })));
  useEffect(() => {
    if (!initialized || !canvas.current) return;
    let frame = 0;
    const fit = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => { void fitView({ padding: 0.14, maxZoom: 1.18 }); });
    };
    const observer = new ResizeObserver(fit);
    observer.observe(canvas.current);
    fit();
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, [fitView, initialized, layout]);
  function connect({ source,target }: Connection) {
    if (source && target && source !== kickoff && target !== kickoff) onConnect?.(source,target);
  }
  const move: OnNodesChange<GraphNode> = changes => {
    const moved = changes.applyTo(nodes).flatMap((node,index) => {
      const old = nodes[index]?.position;
      return old && (node.position.x !== old.x || node.position.y !== old.y) ? [[node.id,node.position] as const] : [];
    });
    if (moved.length) setPositions(previous => ({...previous,...Object.fromEntries(moved)}));
  };
  return <div className={'flow-canvas' + (compact ? ' compact' : '')} ref={canvas}>
    <ReactFlow nodes={nodes} edges={edges} nodeTypes={nodeTypes} onNodesChange={move} onConnect={connect}
      onNodeClick={(_, node) => { if (node.id !== kickoff) onSelect?.(node.id); }}
      onEdgeDoubleClick={(_, edge) => { if (edge.source !== kickoff) onDisconnect?.(edge.source, edge.target); }}
      nodesDraggable={editable} nodesConnectable={editable && Boolean(onConnect)} deleteKeyCode={null}
      fitView minZoom={0.15} maxZoom={2} fitViewOptions={{padding:0.19, maxZoom:1.12}}
      proOptions={{ hideAttribution: true }}>
      <Background color="var(--border)" gap={19} size={1.4}/>
      {!compact && <><Controls showInteractive={false}/><MiniMap pannable zoomable nodeColor="var(--accent-2)" maskColor="var(--accent-wash)"/></>}
    </ReactFlow>
    {!compact && <button type="button" className="flow-layout p-button" onClick={() => {
      setPositions({}); requestAnimationFrame(() => { void fitView({ padding:0.16, maxZoom:1.12 }); });
    }}>Auto-layout</button>}
  </div>;
}
export default function Flow(props: Props) {
  return <ReactFlowProvider><Canvas {...props}/></ReactFlowProvider>;
}
