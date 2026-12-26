import { ArrowRight, BookOpenText, Check, Feather, Network, Sparkles, Users } from 'lucide-react';
import { useApp } from './context';

export default function GettingStarted({ compact = false }: { compact?: boolean }) {
  const { story, navigate, openModal } = useApp();
  const steps = [
    { title: 'Meet your first character', description: 'Give your story a perspective to follow.', icon: Users, done: story.stats.characters > 0, action: () => openModal('entity', { type: 'Character' }) },
    { title: 'Connect your world', description: 'Add a place, rule, or piece of history.', icon: Network, done: story.stats.entities > story.stats.characters, action: () => navigate('world') },
    { title: 'Write the first chapter', description: 'Start with a sentence. The rest can follow.', icon: Feather, done: story.stats.chapters > 0, action: () => openModal('chapter') },
  ];
  const complete = steps.filter(step => step.done).length;

  return (
    <section className={`card getting-started ${compact ? 'compact' : ''}`} aria-label="Getting started">
      <div className="getting-started-heading">
        <span className="getting-started-icon"><Sparkles size={21} aria-hidden="true" /></span>
        <div><h2>Make this world yours.</h2><p>Three small steps to get your story moving.</p></div>
        <span className="getting-started-count">{complete} / {steps.length} complete</span>
      </div>
      <div className="getting-started-steps">
        {steps.map(step => (
          <button key={step.title} type="button" onClick={step.action} className={step.done ? 'done' : ''}>
            <span className="getting-step-icon">{step.done ? <Check size={18} aria-hidden="true" /> : <step.icon size={18} aria-hidden="true" />}</span>
            <span><strong>{step.title}</strong><small>{step.description}</small></span>
            <ArrowRight size={16} aria-hidden="true" />
          </button>
        ))}
      </div>
      {!compact && <p className="getting-started-note"><BookOpenText size={15} aria-hidden="true" /> Everything you add is connected across your workspace.</p>}
    </section>
  );
}
