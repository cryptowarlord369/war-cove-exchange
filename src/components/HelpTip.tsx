import { HelpCircle } from 'lucide-react';

interface HelpTipProps {
  text: string;
}

/**
 * Lightweight plain-language helper chip for beginners.
 */
export function HelpTip({ text }: HelpTipProps) {
  return (
    <span className="help-tip" tabIndex={0} aria-label={text}>
      <HelpCircle size={12} />
      <span className="help-tip-bubble" role="tooltip">
        {text}
      </span>
    </span>
  );
}
