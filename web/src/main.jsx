import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import '../standalone-ui.css';
// Maps the --th-* tokens the diagram kit reads onto the shared tokens (vendor header: load after standalone-ui.css).
import './th-bridge/th-bridge.css';
import './top-menu/top-menu.css';
import './agent-run/agent-run.css';
import './evidence/evidence.css';
// The Form | JSON pane (step detail, gateway trace, policy and measured tabs) is unstyled without it.
import './components/JsonPane.css';
// Load Story control styles with the initial shell, before its lazy overlay injects styles.
import './story/story.css';
import './app.css';
createRoot(document.getElementById('root')).render(<App />);
