import * as echarts from 'echarts';
import { useEffect, useRef, useState } from 'react';

export default function SalesChart() {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    if (!open) return;
    const chart = echarts.init(ref.current);
    chart.setOption({
      xAxis: { type: 'category', data: ['Tents', 'Packs', 'Boots'] },
      yAxis: {},
      series: [{ type: 'bar', data: [120, 200, 150] }],
    });
    return () => chart.dispose();
  }, [open]);

  return (
    <section className="chart">
      <button onClick={() => setOpen(true)}>Show sales trends</button>
      {open && <div ref={ref} style={{ height: 300 }} />}
    </section>
  );
}
