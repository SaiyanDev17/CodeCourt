// SubmissionsService.submit() — contest gating unit tests (mocked, no DB/Redis).
// Covers the fix for contest submissions being scored as practice / ungated:
//  - practice submissions (no contestId) are unaffected
//  - contest submissions require an existing, ongoing contest within its
//    time window, containing the submitted problem
//  - eligible submitters are (idempotently) registered before judging

jest.mock('./model', () => ({
  create: jest.fn(),
  findById: jest.fn(),
  findByIdAndUpdate: jest.fn(),
}));
jest.mock('../problems/model', () => ({
  findById: jest.fn(),
}));
jest.mock('../contests/model', () => ({
  Contest: { findById: jest.fn() },
  ContestScore: {},
}));
jest.mock('../contests/service', () => ({
  registerForContest: jest.fn(),
}));
jest.mock('../../jobs/submission.queue', () => ({
  enqueueSubmission: jest.fn().mockResolvedValue(undefined),
}));

const Submission = require('./model');
const Problem = require('../problems/model');
const { Contest } = require('../contests/model');
const contestsService = require('../contests/service');
const { enqueueSubmission } = require('../../jobs/submission.queue');
const submissionsService = require('./service');

const USER_ID = 'user-1';
const PROBLEM_ID = 'problem-1';
const CONTEST_ID = 'contest-1';

const ongoingContest = (overrides = {}) => ({
  _id: CONTEST_ID,
  status: 'ongoing',
  startTime: new Date(Date.now() - 60 * 60 * 1000),
  endTime: new Date(Date.now() + 60 * 60 * 1000),
  problemIds: [PROBLEM_ID],
  participants: [USER_ID],
  ...overrides,
});

beforeEach(() => {
  jest.clearAllMocks();
  enqueueSubmission.mockResolvedValue(undefined);
  Problem.findById.mockResolvedValue({ _id: PROBLEM_ID, status: 'published' });
  Submission.create.mockResolvedValue({ _id: 'submission-1' });
  Submission.findByIdAndUpdate.mockResolvedValue({});
  contestsService.registerForContest.mockResolvedValue({ message: 'Already registered' });
});

describe('SubmissionsService.submit() — practice mode', () => {
  it('submits without contest gating when contestId is absent', async () => {
    const result = await submissionsService.submit(USER_ID, PROBLEM_ID, 'print(1)', 'python');

    expect(result).toEqual({ submissionId: 'submission-1', status: 'queued' });
    expect(Contest.findById).not.toHaveBeenCalled();
    expect(contestsService.registerForContest).not.toHaveBeenCalled();
    expect(Submission.create).toHaveBeenCalledWith(
      expect.objectContaining({ contestId: null, verdict: 'PENDING' }),
    );
    expect(enqueueSubmission).toHaveBeenCalledWith(
      expect.objectContaining({ contestId: null }),
    );
  });
});

describe('SubmissionsService.submit() — contest mode', () => {
  it('accepts an ongoing contest submission for a contest problem and registers the user', async () => {
    Contest.findById.mockResolvedValue(ongoingContest());

    const result = await submissionsService.submit(
      USER_ID, PROBLEM_ID, 'print(1)', 'python', CONTEST_ID,
    );

    expect(result.status).toBe('queued');
    expect(contestsService.registerForContest).toHaveBeenCalledWith(CONTEST_ID, USER_ID);
    expect(Submission.create).toHaveBeenCalledWith(
      expect.objectContaining({ contestId: CONTEST_ID }),
    );
    expect(enqueueSubmission).toHaveBeenCalledWith(
      expect.objectContaining({ contestId: CONTEST_ID }),
    );
  });

  it('rejects with 404 when the contest does not exist', async () => {
    Contest.findById.mockResolvedValue(null);

    await expect(
      submissionsService.submit(USER_ID, PROBLEM_ID, 'print(1)', 'python', CONTEST_ID),
    ).rejects.toMatchObject({ statusCode: 404, message: 'Contest not found' });

    expect(Submission.create).not.toHaveBeenCalled();
    expect(enqueueSubmission).not.toHaveBeenCalled();
  });

  it('rejects with 400 when the contest has ended', async () => {
    Contest.findById.mockResolvedValue(ongoingContest({ status: 'ended' }));

    await expect(
      submissionsService.submit(USER_ID, PROBLEM_ID, 'print(1)', 'python', CONTEST_ID),
    ).rejects.toMatchObject({ statusCode: 400, message: 'Contest is not ongoing' });

    expect(Submission.create).not.toHaveBeenCalled();
    expect(contestsService.registerForContest).not.toHaveBeenCalled();
  });

  it('rejects with 400 before the contest window opens', async () => {
    Contest.findById.mockResolvedValue(
      ongoingContest({
        status: 'upcoming',
        startTime: new Date(Date.now() + 60 * 60 * 1000),
        endTime: new Date(Date.now() + 2 * 60 * 60 * 1000),
      }),
    );

    await expect(
      submissionsService.submit(USER_ID, PROBLEM_ID, 'print(1)', 'python', CONTEST_ID),
    ).rejects.toMatchObject({ statusCode: 400, message: 'Contest is not ongoing' });

    expect(Submission.create).not.toHaveBeenCalled();
  });

  it('accepts inside the window even if status still says upcoming (cron lag)', async () => {
    Contest.findById.mockResolvedValue(ongoingContest({ status: 'upcoming' }));

    const result = await submissionsService.submit(
      USER_ID, PROBLEM_ID, 'print(1)', 'python', CONTEST_ID,
    );

    expect(result.status).toBe('queued');
    expect(contestsService.registerForContest).toHaveBeenCalledWith(CONTEST_ID, USER_ID);
  });

  it('matches problem membership against ObjectId-like values', async () => {
    Contest.findById.mockResolvedValue(
      ongoingContest({ problemIds: [{ toString: () => PROBLEM_ID }] }),
    );

    const result = await submissionsService.submit(
      USER_ID, PROBLEM_ID, 'print(1)', 'python', CONTEST_ID,
    );

    expect(result.status).toBe('queued');
  });

  it('rejects when the contest time window has passed even if status is stale-ongoing', async () => {
    Contest.findById.mockResolvedValue(
      ongoingContest({ endTime: new Date(Date.now() - 1000) }),
    );

    await expect(
      submissionsService.submit(USER_ID, PROBLEM_ID, 'print(1)', 'python', CONTEST_ID),
    ).rejects.toMatchObject({ statusCode: 400, message: 'Contest is not ongoing' });

    expect(Submission.create).not.toHaveBeenCalled();
  });

  it('rejects when the contest has no problem list (fail closed)', async () => {
    Contest.findById.mockResolvedValue(ongoingContest({ problemIds: [] }));

    await expect(
      submissionsService.submit(USER_ID, PROBLEM_ID, 'print(1)', 'python', CONTEST_ID),
    ).rejects.toMatchObject({ statusCode: 400, message: 'Problem is not part of this contest' });

    expect(Submission.create).not.toHaveBeenCalled();
  });

  it('propagates registration failures before creating the submission', async () => {
    Contest.findById.mockResolvedValue(ongoingContest());
    const registerError = new Error('Cannot register for ended contest');
    registerError.statusCode = 400;
    contestsService.registerForContest.mockRejectedValue(registerError);

    await expect(
      submissionsService.submit(USER_ID, PROBLEM_ID, 'print(1)', 'python', CONTEST_ID),
    ).rejects.toMatchObject({ statusCode: 400 });

    expect(Submission.create).not.toHaveBeenCalled();
    expect(enqueueSubmission).not.toHaveBeenCalled();
  });

  it('marks the submission RE and rethrows when enqueueing fails', async () => {
    Contest.findById.mockResolvedValue(ongoingContest());
    enqueueSubmission.mockRejectedValueOnce(new Error('redis unavailable'));

    await expect(
      submissionsService.submit(USER_ID, PROBLEM_ID, 'print(1)', 'python', CONTEST_ID),
    ).rejects.toThrow('redis unavailable');

    expect(Submission.findByIdAndUpdate).toHaveBeenCalledWith(
      'submission-1',
      expect.objectContaining({ verdict: 'RE' }),
    );
  });

  it('rejects when the problem is not part of the contest', async () => {
    Contest.findById.mockResolvedValue(ongoingContest({ problemIds: ['other-problem'] }));

    await expect(
      submissionsService.submit(USER_ID, PROBLEM_ID, 'print(1)', 'python', CONTEST_ID),
    ).rejects.toMatchObject({ statusCode: 400, message: 'Problem is not part of this contest' });

    expect(Submission.create).not.toHaveBeenCalled();
    expect(contestsService.registerForContest).not.toHaveBeenCalled();
  });
});
