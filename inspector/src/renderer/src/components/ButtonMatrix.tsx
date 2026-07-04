import { BUTTON_BYTES, KNOWN_BUTTONS } from '../knowledge'

const BITS = [0, 1, 2, 3, 4, 5, 6, 7]

export function ButtonMatrix({ bytes }: { bytes: number[] }) {
  return (
    <div className="matrix">
      <div className="matrixHead">
        <span />
        {BITS.map((bit) => <span key={bit} className="bitHead">bit{bit}</span>)}
      </div>
      {BUTTON_BYTES.map((byteIdx) => {
        const val = bytes[byteIdx] ?? 0
        return (
          <div key={byteIdx} className="matrixRow">
            <span className="rowLabel">byte {byteIdx}</span>
            {BITS.map((bit) => {
              const on = (val & (1 << bit)) !== 0
              const name = KNOWN_BUTTONS[`${byteIdx}:${bit}`]
              return (
                <span
                  key={bit}
                  className={`cell ${on ? 'on' : ''} ${name ? 'named' : ''}`}
                  title={name ? `${name} (byte ${byteIdx}, bit ${bit})` : `byte ${byteIdx} bit ${bit} — unmapped`}
                >
                  {name ? name.slice(0, 3) : ''}
                </span>
              )
            })}
          </div>
        )
      })}
    </div>
  )
}
