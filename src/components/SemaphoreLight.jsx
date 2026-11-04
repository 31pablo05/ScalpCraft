export default function SemaphoreLight({ 
  nombre, 
  estado, 
  label, 
  valor, 
  peso = 1.0, 
  destacado = false 
}) {
  // Clases del círculo según el estado
  const getCircleClasses = () => {
    const baseClasses = "w-3.5 h-3.5 rounded-full flex-shrink-0"
    
    switch (estado) {
      case 'verde':
        return `${baseClasses} bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.5)]`
      case 'amarillo':
        return `${baseClasses} bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.5)] animate-pulse`
      case 'rojo':
        return `${baseClasses} bg-red-400 shadow-[0_0_8px_rgba(248,113,113,0.5)]`
      default:
        return `${baseClasses} bg-slate-600`
    }
  }

  // Clases del chip de label
  const getChipClasses = () => {
    const baseClasses = "text-[10px] px-2 py-0.5 rounded border font-medium"
    
    switch (estado) {
      case 'verde':
        return `${baseClasses} bg-emerald-500/15 text-emerald-400 border-emerald-500/30`
      case 'amarillo':
        return `${baseClasses} bg-amber-500/15 text-amber-400 border-amber-500/30`
      case 'rojo':
        return `${baseClasses} bg-red-500/15 text-red-400 border-red-500/30`
      default:
        return `${baseClasses} bg-slate-700/50 text-slate-500 border-slate-700`
    }
  }

  // Renderizar puntos según el peso
  const renderWeightDots = () => {
    let dots = ''
    if (peso >= 2.0) {
      dots = '●●●'
    } else if (peso >= 1.5) {
      dots = '●●'
    } else {
      dots = '●'
    }
    return <span className="text-xs text-slate-600 ml-1">{dots}</span>
  }

  // Clases del contenedor
  const containerClasses = `
    flex items-center gap-3 p-2 rounded-md
    ${destacado && estado !== 'gris' 
      ? `border-l-2 ${
          estado === 'verde' ? 'border-l-emerald-400' :
          estado === 'amarillo' ? 'border-l-amber-400' :
          'border-l-red-400'
        }`
      : ''
    }
  `

  return (
    <div className={containerClasses}>
      {/* Círculo de luz */}
      <div className={getCircleClasses()} />

      {/* Información del filtro */}
      <div className="flex-1 min-w-0">
        <div className="text-xs text-slate-300 font-medium flex items-center">
          {destacado && <span className="mr-1">⭐</span>}
          {nombre}
          {renderWeightDots()}
        </div>
      </div>

      {/* Estado y valor */}
      <div className="flex flex-col items-end gap-0.5">
        <span className={getChipClasses()}>
          {label}
        </span>
        {valor && (
          <span className="text-xs text-slate-500 font-mono">
            {valor}
          </span>
        )}
      </div>
    </div>
  )
}
