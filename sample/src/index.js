import Resolver from '@forge/resolver';
import { backlogBrief } from './backlog.js';
import { listProjects, readItem } from './lookups.js';

const resolver = new Resolver();

resolver.define('brief', ({ payload }) => backlogBrief(payload.boardId));
resolver.define('item', ({ payload }) => readItem(payload.key));
resolver.define('projects', () => listProjects());

export const handler = resolver.getDefinitions();
