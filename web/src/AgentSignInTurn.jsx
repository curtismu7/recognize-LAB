import { Tag } from './evidence/Tag.jsx';
import CopyButton from './agent-run/CopyButton.jsx';
import PingSpinner from './agent-run/PingSpinner.jsx';
import ToolCallLine from './agent-run/ToolCallLine.jsx';

const OUTCOME = { PERMIT: 'ok', DENY: 'bad', HOLD: 'warn', ERROR: 'bad' };

// Lab-owned use of AgentColumn's renderTurn API. Its slots preserve the shared
// avatar, step visibility and pacing; authentication and explicit errors are red.
export default function AgentSignInTurn({ turn, newest, thinking, stepsNode, mark, consumer }) {
  return (
    <li className="turn" data-testid="turn">
      <div className="turn__you">
        <span className="avatar" aria-hidden="true">You</span>
        <p className="turn__said">{turn.you}</p>
      </div>
      <div className="turn__agent">
        {mark}
        <div className="turn__body">
          {stepsNode}
          {thinking ? (turn.workingNode || <PingSpinner size={44} label="Working on it…" />) : (
            <div className="turn__answer" data-testid="turn-answer">
              <p className={turn.signinNeeded || turn.outcome === 'ERROR' ? 'turn--error' : undefined} role={turn.signinNeeded || turn.outcome === 'ERROR' ? 'alert' : undefined} data-testid="turn-answer-text">{turn.text}</p>
              <div className="turn__tools">
                {turn.outcome && !consumer && <Tag state={OUTCOME[turn.outcome] || 'info'}>{turn.outcome}</Tag>}
                {turn.text && <CopyButton text={turn.text} label="Copy reply" />}
              </div>
              {!consumer && <ToolCallLine call={turn.call} newest={newest} />}
            </div>
          )}
        </div>
      </div>
    </li>
  );
}
