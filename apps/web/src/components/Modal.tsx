import type { ComponentChildren } from "preact";

interface ModalProps {
  title: string;
  eyebrow?: string;
  children: ComponentChildren;
  onClose?: () => void;
  wide?: boolean;
  className?: string;
}

export function Modal({ title, eyebrow, children, onClose, wide, className = "" }: ModalProps) {
  return (
    <div className="modal-backdrop" role="presentation" onPointerDown={(event) => {
      if (event.target === event.currentTarget && onClose) onClose();
    }}>
      <section className={`modal-panel ${wide ? "modal-wide" : ""} ${className}`} role="dialog" aria-modal="true" aria-label={title}>
        <header className="modal-header">
          <div>{eyebrow && <span className="eyebrow">{eyebrow}</span>}<h2>{title}</h2></div>
          {onClose && <button className="modal-close" aria-label="关闭" onClick={onClose}>×</button>}
        </header>
        <div className="modal-content">{children}</div>
      </section>
    </div>
  );
}
