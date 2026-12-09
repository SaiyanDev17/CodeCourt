/**
 * Contest-flow tests for the problem page:
 * arriving via /problems/<slug>?contestId=<id> must (a) show an accurate
 * banner and (b) send contestId with the submission so the backend scores
 * it on the leaderboard — and must NOT submit when the contest is ended.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import ProblemPage from './page'
import api from '@/lib/api'

vi.mock('@/lib/api')

vi.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'two-sum' }),
  useSearchParams: () => new URLSearchParams('contestId=contest-1'),
}))

vi.mock('@/components/Editor/MonacoEditor', () => ({
  default: ({ onChange }: { onChange: (code: string, lang: 'cpp' | 'python') => void }) => (
    <button onClick={() => onChange('print(1)', 'python')}>set-code</button>
  ),
}))

vi.mock('@/components/Editor/SubmitButton', () => ({
  default: ({ onSubmit }: { onSubmit: () => void }) => (
    <button onClick={onSubmit}>Submit</button>
  ),
}))

vi.mock('@/components/Problem/ProblemStatement', () => ({
  default: ({ markdownContent }: { markdownContent: string }) => (
    <div>{markdownContent}</div>
  ),
}))

vi.mock('@/components/Submission/SubmissionHistory', () => ({
  SubmissionHistory: () => <div>submission history</div>,
}))

vi.mock('@/store/auth.store', () => ({
  useAuthStore: (selector: any) =>
    selector({ user: { _id: 'user-1', email: 't@e.com' }, accessToken: 'tok' }),
}))

vi.mock('@/lib/socket', () => {
  const socket = {
    on: vi.fn(),
    off: vi.fn(),
    connect: vi.fn(),
    disconnect: vi.fn(),
    connected: true,
    auth: {},
  }
  return {
    getSocket: () => socket,
    connectSocket: () => socket,
    isSocketConnected: () => true,
  }
})

const mockProblem = {
  _id: 'problem-1',
  title: 'Two Sum',
  slug: 'two-sum',
  description: 'desc',
  constraints: 'none',
  timeLimit: 1000,
  memoryLimit: 256,
  difficulty: 'easy' as const,
  sampleTestCases: [{ input: '1\n2\n3', output: '3' }],
  status: 'published' as const,
  authorId: 'author-1',
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
}

let contestStatus = 'ongoing'

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('alert', vi.fn())
  contestStatus = 'ongoing'

  vi.mocked(api.get).mockImplementation(async (url: string) => {
    if (url.startsWith('/problems/')) return { data: { problem: mockProblem } } as any
    if (url.startsWith('/contests/')) {
      const now = Date.now()
      const ended = contestStatus === 'ended'
      return {
        data: {
          contest: {
            _id: 'contest-1',
            title: 'Weekly Contest',
            status: contestStatus,
            startTime: new Date(ended ? now - 2 * 3600_000 : now - 60_000).toISOString(),
            endTime: new Date(ended ? now - 60_000 : now + 3600_000).toISOString(),
          },
        },
      } as any
    }
    if (url.startsWith('/agent/my-hints')) return { data: { hints: [], hints_remaining: 3 } } as any
    return { data: {} } as any
  })
  vi.mocked(api.post).mockResolvedValue({ data: { submissionId: 'sub-1' } } as any)
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('shows the counting banner and sends contestId when the contest is ongoing', async () => {
  render(<ProblemPage />)

  await waitFor(() => {
    expect(screen.getByText(/will count toward the contest leaderboard/)).toBeInTheDocument()
  })

  fireEvent.click(screen.getByText('set-code'))
  fireEvent.click(screen.getByText('Submit'))

  await waitFor(() => {
    expect(api.post).toHaveBeenCalledWith(
      '/submissions',
      expect.objectContaining({ problemId: 'problem-1', contestId: 'contest-1' }),
    )
  })
})

it('shows the not-accepting banner and does not submit when the contest has ended', async () => {
  contestStatus = 'ended'
  render(<ProblemPage />)

  await waitFor(() => {
    expect(screen.getByText(/not currently accepting submissions/)).toBeInTheDocument()
  })

  fireEvent.click(screen.getByText('set-code'))
  fireEvent.click(screen.getByText('Submit'))

  expect(api.post).not.toHaveBeenCalled()
})
