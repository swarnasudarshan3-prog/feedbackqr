import { useId } from 'react'
import {
  useFieldArray,
  useWatch,
  type Control,
  type FieldErrors,
  type UseFormRegister,
} from 'react-hook-form'
import { motion } from 'framer-motion'
import { AnimatedInput } from '@/components/ui/AnimatedInput'
import { ActionButton } from '@/components/forms/ActionButton'
import { QUESTION_TYPES, type FormValues } from '@/components/forms/formSchema'

interface QuestionEditorProps {
  index: number
  total: number
  control: Control<FormValues>
  register: UseFormRegister<FormValues>
  errors: FieldErrors<FormValues>
  /** Existing question on a form that already has responses: cannot be removed or change type. */
  locked: boolean
  onMove: (from: number, to: number) => void
  onRemove: (index: number) => void
}

export function QuestionEditor({
  index,
  total,
  control,
  register,
  errors,
  locked,
  onMove,
  onRemove,
}: QuestionEditorProps) {
  const baseId = useId()
  const type = useWatch({ control, name: `questions.${index}.type` })
  const options = useFieldArray({ control, name: `questions.${index}.options` })
  const qErrors = errors.questions?.[index]
  const optionsError = qErrors?.options?.message ?? qErrors?.options?.root?.message
  const lockedHint = `lock-${baseId}`

  return (
    <motion.li
      layout
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, x: -20 }}
      whileHover={{ boxShadow: '0 10px 30px rgba(124, 58, 237, 0.15)' }}
      className="list-none rounded-2xl border border-white/30 bg-white/60 p-4 shadow-md backdrop-blur"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-gray-800">Question {index + 1}</h3>
        <div className="flex gap-1.5" role="group" aria-label={`Actions for question ${index + 1}`}>
          <ActionButton
            onClick={() => onMove(index, index - 1)}
            disabled={index === 0}
            aria-label={`Move question ${index + 1} up`}
          >
            <span aria-hidden="true">↑</span>
          </ActionButton>
          <ActionButton
            onClick={() => onMove(index, index + 1)}
            disabled={index === total - 1}
            aria-label={`Move question ${index + 1} down`}
          >
            <span aria-hidden="true">↓</span>
          </ActionButton>
          <ActionButton
            tone="danger"
            onClick={() => onRemove(index)}
            disabled={locked}
            aria-describedby={locked ? lockedHint : undefined}
            aria-label={`Remove question ${index + 1}`}
          >
            Remove
          </ActionButton>
        </div>
      </div>

      {locked && (
        <p id={lockedHint} className="mb-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
          This form already has responses, so this question cannot be removed and its type cannot be
          changed. You can still edit its text, requirement, and order.
        </p>
      )}

      <div className="grid gap-3 sm:grid-cols-[1fr_12rem]">
        <AnimatedInput
          label="Question text"
          placeholder="e.g. How was your visit?"
          error={qErrors?.label?.message}
          {...register(`questions.${index}.label`)}
        />
        <div>
          <label htmlFor={`${baseId}-type`} className="mb-1 block text-sm font-medium">
            Type
          </label>
          <select
            id={`${baseId}-type`}
            disabled={locked}
            className="w-full rounded-xl border-2 border-gray-200 bg-white/80 px-3 py-3 outline-none focus:border-purple-500 disabled:cursor-not-allowed disabled:opacity-60"
            {...register(`questions.${index}.type`, {
              onChange: (e: { target: { value: string } }) => {
                if (e.target.value === 'choice' && options.fields.length === 0) {
                  options.append([{ value: '' }, { value: '' }])
                }
              },
            })}
          >
            {QUESTION_TYPES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      <label className="mt-3 flex w-fit cursor-pointer items-center gap-2 text-sm text-gray-800">
        <input
          type="checkbox"
          role="switch"
          className="h-4 w-4 accent-purple-600 focus-visible:ring-2 focus-visible:ring-purple-500"
          {...register(`questions.${index}.required`)}
        />
        Required
      </label>

      {type === 'choice' && (
        <fieldset className="mt-4 space-y-2">
          <legend className="text-sm font-medium text-gray-800">Options (at least 2)</legend>
          {options.fields.map((field, i) => (
            <div key={field.id} className="flex items-center gap-2">
              <input
                aria-label={`Question ${index + 1} option ${i + 1}`}
                placeholder={`Option ${i + 1}`}
                className="min-w-0 flex-1 rounded-xl border-2 border-gray-200 bg-white/80 px-3 py-2 outline-none focus:border-purple-500"
                {...register(`questions.${index}.options.${i}.value`)}
              />
              <ActionButton
                tone="danger"
                onClick={() => options.remove(i)}
                disabled={options.fields.length <= 2}
                aria-label={`Remove option ${i + 1} from question ${index + 1}`}
              >
                <span aria-hidden="true">✕</span>
              </ActionButton>
            </div>
          ))}
          <ActionButton onClick={() => options.append({ value: '' })} disabled={options.fields.length >= 10}>
            + Add option
          </ActionButton>
          {optionsError && (
            <p role="alert" className="text-sm text-red-500">
              {optionsError}
            </p>
          )}
        </fieldset>
      )}
    </motion.li>
  )
}
