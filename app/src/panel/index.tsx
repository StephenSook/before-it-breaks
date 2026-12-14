import ForgeReconciler, { Text } from '@forge/react';
import { notBuilt } from '../not-built.ts';

ForgeReconciler.render(<Text>{notBuilt('This panel').say}</Text>);
