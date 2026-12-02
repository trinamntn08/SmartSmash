import { createRoot } from 'react-dom/client';
import { PipelineBuilder } from './PipelineBuilder';
import '../review/styles.css';
import './pipeline.css';

const root = document.getElementById('root');
if (!root) throw new Error('Missing SmartFlow app root.');
createRoot(root).render(<PipelineBuilder />);
