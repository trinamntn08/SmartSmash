import { createRoot } from 'react-dom/client';
import { App } from './review/App';
import './review/styles.css';

const root = document.getElementById('root');
if (!root) throw new Error('Missing SmartSmash app root.');
createRoot(root).render(<App />);
