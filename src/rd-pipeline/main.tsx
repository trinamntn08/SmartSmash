import { createRoot } from 'react-dom/client';
import { SmartFlowEditor } from './SmartFlowEditor';
import '../review/styles.css';
import './pipeline.css';

const root = document.getElementById('root');
if (!root) throw new Error('Missing SmartFlow app root.');
createRoot(root).render(<SmartFlowEditor />);
