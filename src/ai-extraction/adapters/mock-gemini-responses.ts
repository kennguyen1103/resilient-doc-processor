/**
 * Response bodies replayed by MockGeminiAdapter (ADR-0003). Each is a verbatim copy of a file in
 * test/fixtures/gemini/ (see its README for which are live captures), because application code
 * cannot read test/. A unit test keeps the copies equal to the fixtures.
 *
 * The bodies go through the real error classifier and response parser, so they must keep the
 * exact Gemini shapes (`google.rpc` details, response envelope, `thoughtSignature` parts).
 */

/** `200-success.json`: invoice US-001 with tax; passes the schema and business rules. */
export const SUCCESS_BODY = {
  candidates: [
    {
      content: {
        parts: [
          {
            text: '{"documentType":"invoice","totalAmount":154.06,"currency":"USD","items":[{"description":"Front and rear brake cables","amount":100.0,"quantity":1.0,"unitPrice":100.0},{"description":"New set of pedal arms","amount":30.0,"quantity":2.0,"unitPrice":15.0},{"description":"Labor 3hrs","amount":15.0,"quantity":3.0,"unitPrice":5.0}],"documentDate":"2019-02-11","documentNumber":"US-001","taxAmount":9.06}',
            thoughtSignature:
              'ErUICrIIAVjVB3sTAqna9Hy18wC54AoG1hmDZ0XNGXlm8ahRgzDOerk34wOLLNCBJPejXF/GU+gK1Rdq24P7J92eZgU0sKxjSzg+qbV0l33aKlFZzd0LpKRzjvA1P1ANcImesZcvgO6Y4B5xqij0emi0J9FBv80wsnenH6PL3IAX59AIqNoZqW36I6/22VwUmBJT0pMtWjyVwM9dzYDgIiwbwPfLYDJFk2jmQ2juVh8kJA7tJRsbOi5SLYnvzKSE+0nYk7F0VdwXKchNi+hwKPORvrc7IeJGdkF0yt4wkckpfQ/8Ffn7A6TemPOdEgdrZEiQYnMoJ/cpOmbm5MuNZYAy5BoidtWmxj+YSzZHB19FTbJSbGl7NrqDJtqByU9KcKQWfKZY3iqCPJzblwCmC+cZ9HP9ndam4BWsgKpmbg8xPmhjZWXC3LYjoWW0OL0kd9wbHFBka1FnSTRrdbMKOP9SLQBOfNJ2KgwqMMRTlMs12/1ab/Y5umj5KYAt08Ki93WknZNBz8rhN0wqGw8ajITOaGNpDfoSVPrWBvjnCFZXLmSgyFgW7z7W+hB49rutNmz05t/N7WvqrGnBiOf94aVK3tP18TDB3VtG+1dCajrhVYDcRHvOfAcAgBZAcuuE7c7oDhEFL7kF2thWUo83dMP8Lazmi5A6rs6cLDJjNJ5ynYcEhMZ0eCudBtAxpz2NddftO+npa5iwJeNwC95sQclmeR2qp27Fcbx058hfVM+Zqo+pQB0CvO+5pJWx2h/9ScNSR5zvyDppKPRlp4JoTvKV8mNWFyOliqPAZfFTUtirz2QzEiipDnojbJ8bgt0c69IzQbkhjdR8/gEA2SK8MmhSRIDHU/vleHiKzxP7vulsqJmwSluFKoeyyPNnrsjrJR5oSfZXer9W1HNW/qhV37JI5ly2+NKgu5pbP24ZZW15aBuPBG/JxpBRBsozXBf4pW9RWZya/7jo8z/ySQMyAdMWxEkmFxOkfLMYbcFkWG5QcOJJSgWStjBu9c8mprC3I/2ImWmmpmbzF26iC3XI1p67CoYibMRoV5jPVnM5geXCNg87z2G3mO7HyXvfLoyOJwqsn9S+Ys6z1FZD1d35egi8MFELhkGvLG/n8n8KDMYnUcsJJdMiloe/dnDZPFnYEJzUXtrueFCwSayJE1BqS44ZyQBSoLXG8vTEKPxS5gdMSB6q64J5twVQSmwLUjZsU4RWoNQgjeYeu+bDZW8jbTpb/vh/UMpjkPhDqCrlRPP5/oNfqVQmMJ5zc89i1JjKuZfzrXl8N6kddYf2pVvsYglrqE/eWVTrzpcQvmT3WUV9UrSANS9zfpGIkZdKCNw6eIWogMlbQlDOLcL2VFUu3blju300JEt4mGY55BGxrqWTpjLtKDipt4fg0UBOMvF47ky4NC93WfoVnSI8wvvVB8aKfOPqUJdW',
          },
        ],
        role: 'model',
      },
      finishReason: 'STOP',
      index: 0,
    },
  ],
  usageMetadata: {
    promptTokenCount: 1130,
    candidatesTokenCount: 133,
    totalTokenCount: 1695,
    promptTokensDetails: [
      {
        modality: 'TEXT',
        tokenCount: 38,
      },
      {
        modality: 'IMAGE',
        tokenCount: 1092,
      },
    ],
    thoughtsTokenCount: 432,
    serviceTier: 'standard',
  },
  modelVersion: 'gemini-3.8-flash',
  responseId: 'Uo0ja-GjL6G74t4PlMKS4AY',
};

/** `200-placeholder-values.json`: blank template, total 0 and "Your Description" items. */
export const PLACEHOLDER_VALUES_BODY = {
  candidates: [
    {
      content: {
        parts: [
          {
            text: '{"documentType":"invoice","totalAmount":0.0,"currency":"USD","items":[{"description":"Your Description","amount":0.0,"quantity":1.0,"unitPrice":0.0},{"description":"Your Description","amount":0.0,"quantity":1.0,"unitPrice":0.0},{"description":"Your Description","amount":0.0,"quantity":1.0,"unitPrice":0.0},{"description":"Your Description","amount":0.0,"quantity":1.0,"unitPrice":0.0},{"description":"Your Description","amount":0.0,"quantity":1.0,"unitPrice":0.0},{"description":"Your Description","amount":0.0,"quantity":1.0,"unitPrice":0.0}],"documentDate":"2022-06-26","documentNumber":"INV-12345-1"}',
            thoughtSignature:
              'Es8HCswHAVjVB3tcDQ2qVx1DP9+G9lhf0v+TloRUQ0ZFDRNPEMVfVPIS698RJ3xDhSBx2Fwdlyvsi1Vp5a1I+KCKl1jAB0fFLktZbdXnemuqVoP3kTJa+OCd8L+v7pNYRqyWDNFxziHpZg/z8A8nJP+G66GW7Ez1JuR/6PZHx58u10lnEi3WpICXSVL8q5xCkcySN0zeBsoVB9XtoMGyfyBDxZIqvyhiYfdTyFnUiotFkZ5PDndgJ4PdVthiJ2niVidZT/1QlQb0kRaAzht1Sp5hPaqZZVqp6LMztffPQa87aSkoadI+LJHJzEUNcsDS1BxZHJSuVTjd8LBQz4ioGBa64ZIDJb1t3EYyRNMUWKrB4VT4W1Bd+6MP1+ZixVR99USAwnHNOjUdfS9/CW+MzwTEvfQ+pNz0c5qlUCEgSSYxQYeK8JDLdXZ7+l3HG8KwzjHRuz81yzRnCRzN7Qu3Kev1A7TzhPH9gV6Jq6QNq59y7zCcbqrJRKFBlagjtQ4wLU6bgqo4YtjHrP62hWLmvN6I5zGX/0O0DhdTafOMr0yicOY/LPZoGfccbRfl5YGxQi5el5jOppHJcg/bxw9mExOLlCglzQWpfOcQ8F3DJgC7T5PfUh/ChMTWRj22GHcwaAenr7ZZqhgNy/y7vcxRU1WMyqI/Vnv1INcXIORMg61b/6n35sCuXaB4qR6zoV0BJz2lcz3qrFwc+daGufobbLsNBkJj+gZn7AAiekcpjvHTP7xBYMlkRnubSMw6FJjrqCeIrrthGNxQSRSSQwgyCETIsD2EGY8uFJHPj0m6hhK7PU45dswRlh0ge7bNv5vdElLAjbV7iHVtdiBiys50dUHlhuzwszVD//mxINhDltyq3K/0ICBJ7jY5QIVv74u7UrYklr2evVrldrSBlQWhwQKh95T5K/akPQFcWhDgNBQxjWJ6UA+LEMZ7UVhKm8TwHFyL1YJxDcbcC1Sv8l0lFS6KX4SUKR6cB/ZBlDjWeXoQZQ0mRwWiVUvVxFJL417M3LwsYeQnblUa6WygTrmBQzEzUELtsirV6X6LjDmnB3LX1wTVHUG8oC52CSHQmz1EjWaF+j17FEologM/+qwdRCeNEfoyGJLdy6SInU0azYkY6gYxQglnUucHyeLPC1JVS4idpYPCPoDImzzi8bk3uuXAVPL7mgROJ00xisS3odqO5PKzVYEzcQUBvMD/oecW9ctUaNWPmN7Tg+qAiT4ar5vPY5KuwGcGOHAcT5ZbL8mcrCQmaLLFF55ZIuCUe6ti+xqT9cJR374g2cEg/yrXuccR',
          },
        ],
        role: 'model',
      },
      finishReason: 'STOP',
      index: 0,
    },
  ],
  usageMetadata: {
    promptTokenCount: 1130,
    candidatesTokenCount: 191,
    totalTokenCount: 1683,
    promptTokensDetails: [
      {
        modality: 'TEXT',
        tokenCount: 38,
      },
      {
        modality: 'IMAGE',
        tokenCount: 1092,
      },
    ],
    thoughtsTokenCount: 362,
    serviceTier: 'standard',
  },
  modelVersion: 'gemini-3.8-flash',
  responseId: 'dosja-CyLPKZ0-kPwISp2Qg',
};

/** `429-rate-limited.json`: per-minute quota with `RetryInfo.retryDelay`. */
export const RATE_LIMITED_BODY = {
  error: {
    code: 429,
    message:
      'You exceeded your current quota, please check your plan and billing details. For more information on this error, head to: https://aistudio.google.com/docs/rate-limits. To monitor your current usage, head to: https://aistudio.google.com/rate-limit. \n* Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 5, model: gemini-3.8-flash, description: Generate content requests per minute limit exceeded on Free Tier. See https://aistudio.google.com/docs/rate-limits.\nPlease retry in 13.933446345s.',
    status: 'RESOURCE_EXHAUSTED',
    details: [
      {
        '@type': 'type.googleapis.com/google.rpc.Help',
        links: [
          {
            description: 'Learn more about Gemini API quotas',
            url: 'https://aistudio.google.com/docs/rate-limits',
          },
        ],
      },
      {
        '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
        violations: [
          {
            description:
              'Generate content requests per minute limit exceeded on Free Tier. See https://aistudio.google.com/docs/rate-limits.',
            quotaMetric: 'generativelanguage.googleapis.com/generate_content_free_tier_requests',
            quotaId: 'GenerateRequestsPerMinutePerProjectPerModel-FreeTier',
            quotaDimensions: {
              location: 'global',
              model: 'gemini-3.8-flash',
            },
            quotaValue: '5',
          },
        ],
      },
      {
        '@type': 'type.googleapis.com/google.rpc.RetryInfo',
        retryDelay: '13s',
      },
    ],
  },
};

/** `429-per-day-quota.json`: daily quota (`...PerDay...` quotaId). */
export const DAILY_QUOTA_BODY = {
  error: {
    code: 429,
    message:
      'You exceeded your current quota, please check your plan and billing details. Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 20, model: gemini-3.8-flash. Please retry in 7h12m4.5s.',
    status: 'RESOURCE_EXHAUSTED',
    details: [
      {
        '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
        violations: [
          {
            quotaMetric: 'generativelanguage.googleapis.com/generate_content_free_tier_requests',
            quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier',
            quotaDimensions: {
              location: 'global',
              model: 'gemini-3.8-flash',
            },
            quotaValue: '20',
          },
        ],
      },
      {
        '@type': 'type.googleapis.com/google.rpc.RetryInfo',
        retryDelay: '25924s',
      },
    ],
  },
};

/** `503-unavailable.json`: high demand, no retry hint. */
export const UNAVAILABLE_BODY = {
  error: {
    code: 503,
    message:
      'This model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again later.',
    status: 'UNAVAILABLE',
  },
};

const RETRY_INFO = 'type.googleapis.com/google.rpc.RetryInfo';

/** The per-minute 429 with `RetryInfo.retryDelay` set to `retryDelaySeconds` (MOCK_GEMINI_RETRY_DELAY_S). */
export function rateLimitedBody(retryDelaySeconds: number): unknown {
  const body = structuredClone(RATE_LIMITED_BODY) as {
    error: { details: Array<Record<string, unknown>> };
  };
  for (const detail of body.error.details) {
    if (detail['@type'] === RETRY_INFO) detail.retryDelay = `${retryDelaySeconds}s`;
  }
  return body;
}

/**
 * Derived from `SUCCESS_BODY`: the answer was cut off by the output token limit
 * (`finishReason: MAX_TOKENS`, JSON text ends mid-object), as Gemini does for a long document.
 */
export function truncatedBody(): unknown {
  const body = structuredClone(SUCCESS_BODY) as {
    candidates: Array<{ finishReason: string; content: { parts: Array<{ text?: string }> } }>;
  };
  const candidate = body.candidates[0];
  candidate.finishReason = 'MAX_TOKENS';
  for (const part of candidate.content.parts) {
    if (part.text !== undefined) part.text = part.text.slice(0, Math.floor(part.text.length / 2));
  }
  return body;
}

/** Headers of the recorded responses that matter to the classifier (none sends `Retry-After`). */
export function mockHeaders(): Headers {
  return new Headers({ 'content-type': 'application/json; charset=UTF-8' });
}
