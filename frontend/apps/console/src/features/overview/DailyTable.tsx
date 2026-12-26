import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react'
import {
  flexRender,
  getCoreRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type SortingState,
  type OnChangeFn,
} from '@tanstack/react-table'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../../components/ui/table'
import { displayYuan, fields, number, type Day } from './dailyFields'

// 金额是最小单位整数字符串，排序和展示都不能经由浮点数转换。
const buildColumns = (yuan: boolean): ColumnDef<Day>[] => fields.map(([key, title]) => ({
  id: key,
  header: title,
  accessorFn: (row) => (key === 'day' ? row.day : BigInt(row[key])),
  sortingFn: 'basic',
  sortDescFirst: true,
  cell: ({ row }) => {
    if (key === 'day') return row.original.day
    const value = row.original[key]
    return yuan && typeof value === 'string' ? displayYuan(value) : number.format(BigInt(value))
  },
}))

const yuanColumns = buildColumns(true)
const minorColumns = buildColumns(false)

export default function DailyTable({
  yuan,
  daily,
  date,
  sorting,
  setSorting,
  select,
}: {
  yuan: boolean
  daily: Day[]
  date: string
  sorting: SortingState
  setSorting: OnChangeFn<SortingState>
  select: (day: string) => void
}) {
  const table = useReactTable({
    data: daily,
    columns: yuan ? yuanColumns : minorColumns,
    getRowId: (row) => row.day,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  })
  return (
    <Table aria-label="每日订单与资金明细">
      <TableHeader>
        {table.getHeaderGroups().map((group) => (
          <TableRow key={group.id}>
            {group.headers.map(({ column, id }) => {
              const sort = column.getIsSorted()
              const Icon = sort === 'asc' ? ArrowUp : sort === 'desc' ? ArrowDown : ArrowUpDown
              return (
                <TableHead
                  key={id}
                  scope="col"
                  aria-sort={sort === 'asc' ? 'ascending' : sort === 'desc' ? 'descending' : 'none'}
                >
                  <button type="button" onClick={column.getToggleSortingHandler()}>
                    {column.columnDef.header as string}
                    <Icon size={14} />
                  </button>
                </TableHead>
              )
            })}
          </TableRow>
        ))}
      </TableHeader>
      <TableBody>
        {table.getRowModel().rows.map((row) => (
          <TableRow key={row.id} data-state={row.id === date ? 'selected' : undefined}>
            {row.getVisibleCells().map((cell) => (
              <TableCell key={cell.id}>
                {cell.column.id === 'day' ? (
                  <button
                    type="button"
                    aria-label={`在趋势图查看 ${row.id}`}
                    onClick={() => {
                      select(row.id)
                    }}
                  >
                    {row.id}
                  </button>
                ) : (
                  flexRender(cell.column.columnDef.cell, cell.getContext())
                )}
              </TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}
