// Cámara/escáner simulados: la prueba fija globalThis.__nextScan y pulsa "simular-lectura".
export const BarcodeDisplay = ({ value }) => <div data-testid="bc-display">{value}</div>;
export const BarcodeScanner = ({ onDetected }) => (
  <div data-testid="scanner"><button type="button" onClick={() => onDetected(globalThis.__nextScan)}>simular-lectura</button></div>
);
