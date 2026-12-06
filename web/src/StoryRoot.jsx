import { useEffect, useRef, useState } from 'react';
import { createOverlay } from './story/overlay.js';
import { createStory } from './story/engine.js';
import StoryBar from './story/StoryBar.jsx';
import { buildSteps, createHost } from './storyWiring.js';
import { get } from './api.js';
export default function StoryRoot({ go, hops, onExit }) {
  const [story, setStory] = useState(null); const [error, setError] = useState(''); const hopsRef = useRef(hops); hopsRef.current = hops;
  useEffect(() => { let live = true; let parts; document.documentElement.classList.add('story-on');
    get('/api/story').then((r) => { if (!r.ok) throw new Error(r.data.message || 'Story wording could not load.'); if (!live) return; const host = createHost({ win: window, doc: document, go, hops: () => hopsRef.current }); const overlay = createOverlay(); const instance = createStory({ steps: buildSteps(), captions: r.data, overlay, host, store: localStorage, prefix: 'rcg' }); parts = { host, overlay, instance }; let active = false; instance.subscribe((state) => { if (active && !state.active && live) onExit(); active = state.active; }); setStory(instance); instance.start(); }).catch((e) => { if (live) setError(e.message); });
    return () => { live = false; document.documentElement.classList.remove('story-on'); if (parts) { parts.instance.exit().finally(() => { parts.instance.destroy(); parts.host.dispose(); parts.overlay.destroy(); }); } };
  }, []);
  if (error) return <div className="story-bar" role="alert"><span>Story could not start: {error}</span><button onClick={onExit}>Exit</button></div>;
  return story ? <StoryBar story={story} mock /> : null;
}
