import { DndContext, PointerSensor, closestCenter, useSensor, useSensors } from '@dnd-kit/core'
import { SortableContext, arrayMove, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { ChevronDown, ChevronUp, GripVertical } from 'lucide-react'

type Column = { key: string; label: string }
type Props = {
  columns: Column[]
  hidden: string[]
  onToggle: (key: string) => void
  onOrder?: (keys: string[]) => void
}

function PickerRow({ column, checked, toggle, move, first, last }: {
  column: Column; checked: boolean; toggle: () => void
  move?: (step: number) => void; first: boolean; last: boolean
}) {
  const { setNodeRef, setActivatorNodeRef, listeners, transform, transition, isDragging } =
    useSortable({ id: column.key, disabled: !move })
  return <div ref={setNodeRef} className="picker-row" data-dragging={isDragging}
    style={{ transform: CSS.Translate.toString(transform), transition }}>
    {move && <span className="picker-grip" aria-hidden="true" ref={setActivatorNodeRef} {...listeners}>
      <GripVertical size={16} />
    </span>}
    <label><input type="checkbox" checked={checked} onChange={toggle} />{column.label}</label>
    {move && <>
      <button type="button" className="icon-button" aria-label={`上移${column.label}`} disabled={first}
        onClick={() => move(-1)}><ChevronUp size={15} /></button>
      <button type="button" className="icon-button" aria-label={`下移${column.label}`} disabled={last}
        onClick={() => move(1)}><ChevronDown size={15} /></button>
    </>}
  </div>
}

export default function ColumnPicker({ columns, hidden, onToggle, onOrder }: Props) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }))
  const keys = columns.map(column => column.key)
  function move(from: number, to: number) {
    if (from >= 0 && to >= 0 && to < keys.length && from !== to) onOrder?.(arrayMove(keys, from, to))
  }
  return <DndContext sensors={sensors} collisionDetection={closestCenter}
    onDragEnd={({ active, over }) => {
      if (over) move(keys.indexOf(String(active.id)), keys.indexOf(String(over.id)))
    }}>
    <SortableContext items={keys} strategy={verticalListSortingStrategy}>
      {columns.map((column, index) => <PickerRow key={column.key} column={column} checked={!hidden.includes(column.key)}
        toggle={() => onToggle(column.key)} first={index === 0} last={index === columns.length - 1}
        move={onOrder && (step => move(index, index + step))} />)}
    </SortableContext>
  </DndContext>
}
