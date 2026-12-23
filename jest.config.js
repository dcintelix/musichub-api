module.exports = {
  moduleFileExtensions: ['js', 'json', 'ts'],
  rootDir: '.',
  testEnvironment: 'node',
  testRegex: '.*\.spec\.ts$',
  transform: {
    '^.+\\.(t|j)s$': ['ts-jest', { tsconfig: { types: ['node', 'jest'] } }],
  },
  collectCoverageFrom: ['src/**/*.ts', '!src/**/*.d.ts'],
};
