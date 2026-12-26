export default function HeartRateBand({ low, high, y, left, right }) {
  return (
    <g pointerEvents="none" aria-hidden="true">
      <rect x={left} width={right - left} y={y(high)} height={y(low) - y(high)} fill="#10a77d" fillOpacity="0.12" />
      {[low, high].map(value => (
        <line key={value} x1={left} x2={right} y1={y(value)} y2={y(value)}
          stroke="#138263" strokeWidth="1.2" strokeDasharray="4 3" />
      ))}
    </g>
  )
}
