/** Which spans a popover's mini charts read: a service's own, or an edge's calls; none for a dependency. */
import { SparkScope } from '../../../contracts/mapSparklines';
import { GraphNode } from '../../graph';

export function nodeSparkScope(node: GraphNode): SparkScope | undefined {
  return node.kind === 'service' ? { kind: 'service', service: node.name } : undefined;
}

/** A messaging topic -> consumer edge has no calling service: no charts. */
export function edgeSparkScope(source: GraphNode, target: GraphNode): SparkScope | undefined {
  if (source.kind !== 'service') {
    return undefined;
  }
  if (target.kind === 'service') {
    return { kind: 'edgeToService', source: source.name, target: target.name };
  }
  const destinations = target.kind === 'group' ? target.members ?? [] : [target.name];
  return destinations.length > 0 ? { kind: 'edgeToDependency', source: source.name, destinations } : undefined;
}
