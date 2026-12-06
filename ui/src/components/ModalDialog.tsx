import { useEffect, useRef, type ReactNode } from "react";

export function ModalDialog({
  open,
  onClose,
  canClose = true,
  labelledBy,
  className = "",
  children,
}: {
  open: boolean;
  onClose: () => void;
  canClose?: boolean;
  labelledBy: string;
  className?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const pressedOutsideRef = useRef(false);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  if (!open) return null;

  const isOutside = (clientX: number, clientY: number, dialog: HTMLDialogElement) => {
    const r = dialog.getBoundingClientRect();
    return clientX < r.left || clientX > r.right || clientY < r.top || clientY > r.bottom;
  };

  return (
    <dialog
      ref={ref}
      aria-labelledby={labelledBy}
      {...({ closedby: canClose ? "any" : "none" } as Record<string, string>)}
      onClose={() => {
        if (open && canClose) onClose();
      }}
      onCancel={(e) => {
        e.preventDefault();
        if (canClose) onClose();
      }}
      onPointerDown={(e) => {
        const dialog = ref.current;
        if (!dialog || !canClose) {
          pressedOutsideRef.current = false;
          return;
        }
        pressedOutsideRef.current = isOutside(e.clientX, e.clientY, dialog);
      }}
      onPointerUp={(e) => {
        const dialog = ref.current;
        if (!dialog || !canClose) return;
        const supportsClosedBy = "closedBy" in HTMLDialogElement.prototype;
        if (!supportsClosedBy && pressedOutsideRef.current && isOutside(e.clientX, e.clientY, dialog)) {
          onClose();
        }
        pressedOutsideRef.current = false;
      }}
      className={className}
    >
      {children}
    </dialog>
  );
}
