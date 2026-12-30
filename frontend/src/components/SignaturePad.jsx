import { useEffect, useRef, useState } from 'react';

const W = 480;
const H = 180;

/** Draw a signature with the mouse / finger, or take it from a picture of it. onChange(dataUrl | null) gets a transparent PNG. */
export default function SignaturePad({ onChange }) {
  const canvas = useRef(null);
  const drawing = useRef(false);
  const [empty, setEmpty] = useState(true);

  useEffect(() => {
    const c = canvas.current;
    const ctx = c.getContext('2d');
    ctx.lineWidth = 2.4;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#0b2a6f';
  }, []);

  const point = (e) => {
    const r = canvas.current.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * W, ((e.clientY - r.top) / r.height) * H];
  };
  const down = (e) => {
    e.preventDefault();
    canvas.current.setPointerCapture?.(e.pointerId);
    drawing.current = true;
    const ctx = canvas.current.getContext('2d');
    const [x, y] = point(e);
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + 0.01, y + 0.01);
    ctx.stroke();
  };
  const move = (e) => {
    if (!drawing.current) return;
    const ctx = canvas.current.getContext('2d');
    const [x, y] = point(e);
    ctx.lineTo(x, y);
    ctx.stroke();
  };
  const up = () => {
    if (!drawing.current) return;
    drawing.current = false;
    setEmpty(false);
    onChange(canvas.current.toDataURL('image/png'));
  };
  const clear = () => {
    canvas.current.getContext('2d').clearRect(0, 0, W, H);
    setEmpty(true);
    onChange(null);
  };
  const fromFile = (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const img = new Image();
    img.onload = () => {
      const ctx = canvas.current.getContext('2d');
      ctx.clearRect(0, 0, W, H);
      const k = Math.min(W / img.width, H / img.height, 1);
      const w = img.width * k;
      const h = img.height * k;
      ctx.drawImage(img, (W - w) / 2, (H - h) / 2, w, h);
      // a scanned / photographed signature: the white paper becomes transparent
      const data = ctx.getImageData(0, 0, W, H);
      for (let i = 0; i < data.data.length; i += 4) if (data.data[i] > 225 && data.data[i + 1] > 225 && data.data[i + 2] > 225) data.data[i + 3] = 0;
      ctx.putImageData(data, 0, 0);
      URL.revokeObjectURL(img.src);
      setEmpty(false);
      onChange(canvas.current.toDataURL('image/png'));
    };
    img.src = URL.createObjectURL(file);
  };

  return (
    <div>
      <canvas ref={canvas} width={W} height={H} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerLeave={up}
        className="w-full max-w-[480px] touch-none rounded-lg border border-dashed border-slate-400 bg-white" style={{ aspectRatio: `${W} / ${H}` }} />
      <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
        <button type="button" className="btn-ghost btn-xs" onClick={clear} disabled={empty}>Clear</button>
        <label className="btn-ghost btn-xs cursor-pointer">Use a picture of my signature<input type="file" accept="image/png,image/jpeg" className="hidden" onChange={fromFile} /></label>
      </div>
    </div>
  );
}
