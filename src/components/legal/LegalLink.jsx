import { useLegalModal } from "./legalModalContext";

/** <a> normal (sirve con clic derecho / Ctrl+clic), pero un clic simple abre la ventana emergente. */
export default function LegalLink({ href, children, onClick, ...rest }) {
  const { open } = useLegalModal();
  return (
    <a
      href={href}
      {...rest}
      onClick={(e) => {
        onClick?.(e);
        if (!open || e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
        e.preventDefault();
        open(href);
      }}
    >
      {children}
    </a>
  );
}
