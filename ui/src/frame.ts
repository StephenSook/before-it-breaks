type Frame = Pick<Window, 'innerWidth' | 'innerHeight' | 'addEventListener' | 'removeEventListener'>;

/** Jira opens our frame with no height. This waits until the frame has a size, so nothing is drawn or measured too early. */
export function frameHasSize(frame: Frame = window): Promise<void> {
  return new Promise((resolve) => {
    const look = () => {
      if (frame.innerWidth <= 0 || frame.innerHeight <= 0) return;
      frame.removeEventListener('resize', look);
      resolve();
    };
    frame.addEventListener('resize', look);
    look();
  });
}
