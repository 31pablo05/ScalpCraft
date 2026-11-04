export default function ProbabilityMeter({ 
  score = 0, 
  alerta = 'COLD', 
  verdesCount = 0, 
  amarilloCount = 0, 
  totalFiltros = 6 
}) {
  // Calcular inactivos
  const inactivosCount = totalFiltros - verdesCount - amarilloCount

  // Color del score según alerta
  const getScoreColor = () => {
    switch (alerta) {
      case 'HOT':
        return 'text-emerald-400'
      case 'WARM':
        return 'text-amber-400'
      default:
        return 'text-slate-500'
    }
  }

  // Color de la barra
  const getBarColor = () => {
    switch (alerta) {
      case 'HOT':
        return '#10b981' // emerald-500
      case 'WARM':
        return '#f59e0b' // amber-500
      default:
        return '#64748b' // slate-500
    }
  }

  // Texto contextual
  const getContextText = () => {
    if (score >= 75) {
      return { text: 'Setup caliente — revisá el gráfico', color: 'text-emerald-400' }
    } else if (score >= 50) {
      return { text: 'Condiciones parciales — esperá más confluencia', color: 'text-amber-400' }
    } else {
      return { text: 'Sin setup — no operar ahora', color: 'text-slate-500' }
    }
  }

  const contextText = getContextText()

  // Clases del contenedor - con animación si es HOT
  const containerClasses = `
    bg-slate-900 rounded-lg border p-4
    ${alerta === 'HOT' 
      ? 'border-emerald-500/50 shadow-[0_0_20px_rgba(16,185,129,0.3)] animate-pulse' 
      : 'border-slate-800'
    }
  `

  // Calcular arco SVG (semicírculo)
  const svgWidth = 200
  const svgHeight = 110
  const radius = 85
  const strokeWidth = 12
  const center = svgWidth / 2
  const startAngle = Math.PI // 180 grados (izquierda)
  const endAngle = 0 // 0 grados (derecha)
  
  // Coordenadas del arco completo (fondo)
  const startX = center + radius * Math.cos(startAngle)
  const startY = svgHeight + radius * Math.sin(startAngle)
  const endX = center + radius * Math.cos(endAngle)
  const endY = svgHeight + radius * Math.sin(endAngle)
  
  // Path del arco completo (semicírculo de fondo)
  const backgroundPath = `M ${startX},${startY} A ${radius},${radius} 0 0,1 ${endX},${endY}`
  
  // Path del arco de progreso (basado en el score)
  const scoreAngle = startAngle + (endAngle - startAngle) * (score / 100)
  const scoreX = center + radius * Math.cos(scoreAngle)
  const scoreY = svgHeight + radius * Math.sin(scoreAngle)
  const largeArcFlag = score > 50 ? 1 : 0
  const progressPath = `M ${startX},${startY} A ${radius},${radius} 0 ${largeArcFlag},1 ${scoreX},${scoreY}`

  return (
    <div className={containerClasses}>
      {/* Semicírculo SVG */}
      <div className="flex justify-center mb-2">
        <svg width={svgWidth} height={svgHeight} className="overflow-visible">
          {/* Arco de fondo */}
          <path
            d={backgroundPath}
            fill="none"
            stroke="#1e293b"
            strokeWidth={strokeWidth}
            strokeLinecap="round"
          />
          {/* Arco de progreso */}
          <path
            d={progressPath}
            fill="none"
            stroke={getBarColor()}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
          />
        </svg>
      </div>

      {/* Número del score */}
      <div className="text-center -mt-2 mb-4">
        <div className={`text-5xl font-bold font-mono ${getScoreColor()} ${alerta === 'HOT' ? 'animate-pulse' : ''}`}>
          {score.toFixed(1)}
          <span className="text-2xl">%</span>
        </div>
        <div className="text-xs text-slate-500 uppercase tracking-wider mt-1">
          Confluencia
        </div>
      </div>

      {/* Resumen de filtros */}
      <div className="flex items-center justify-center gap-3 mb-3 pb-3 border-b border-slate-800">
        <div className="flex items-center gap-1 text-xs">
          <div className="w-2 h-2 rounded-full bg-emerald-400"></div>
          <span className="text-emerald-400 font-medium">{verdesCount}</span>
          <span className="text-slate-500">verde{verdesCount !== 1 ? 's' : ''}</span>
        </div>
        <div className="flex items-center gap-1 text-xs">
          <div className="w-2 h-2 rounded-full bg-amber-400"></div>
          <span className="text-amber-400 font-medium">{amarilloCount}</span>
          <span className="text-slate-500">alerta{amarilloCount !== 1 ? 's' : ''}</span>
        </div>
        <div className="flex items-center gap-1 text-xs">
          <div className="w-2 h-2 rounded-full bg-slate-600"></div>
          <span className="text-slate-500 font-medium">{inactivosCount}</span>
          <span className="text-slate-500">inactivo{inactivosCount !== 1 ? 's' : ''}</span>
        </div>
      </div>

      {/* Texto contextual */}
      <div className="text-center">
        <p className={`text-sm font-medium ${contextText.color}`}>
          {contextText.text}
        </p>
      </div>
    </div>
  )
}
