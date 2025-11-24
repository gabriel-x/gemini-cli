#!/bin/bash

# Load .env file
if [ -f .env ]; then
  # Create a temp file with CRLF removed
  tr -d '\r' < .env > .env.tmp
  # Export all variables
  set -a
  source .env.tmp
  set +a
  # Clean up
  rm .env.tmp
else
  echo "Error: .env file not found"
  exit 1
fi

# Check if GEMINI_API_COMPAT is set to openai
if [ "$GEMINI_API_COMPAT" != "openai" ]; then
  echo "Warning: GEMINI_API_COMPAT is not set to 'openai'. This script is designed for OpenAI-compatible endpoints."
fi

# Check required variables
if [ -z "$GEMINI_BASE_URL" ]; then
  echo "Error: GEMINI_BASE_URL is not set in .env"
  exit 1
fi

if [ -z "$GEMINI_API_KEY" ]; then
  echo "Error: GEMINI_API_KEY is not set in .env"
  exit 1
fi

MODEL=${OPENAI_MODEL:-"gpt-3.5-turbo"}

echo "Checking LLM availability..."
echo "URL: $GEMINI_BASE_URL/chat/completions"
echo "Model: $MODEL"

# Make the request
response=$(curl -s -w "\nHTTP_STATUS:%{http_code}" -X POST "$GEMINI_BASE_URL/chat/completions" \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $GEMINI_API_KEY" \
  -d "{
    \"model\": \"$MODEL\",
    \"messages\": [{\"role\": \"user\", \"content\": \"Hello, are you available?\"}],
    \"max_tokens\": 10
  }")

# Extract body and status
http_status=$(echo "$response" | tail -n1 | cut -d: -f2)
body=$(echo "$response" | sed '$d')

if [ "$http_status" -eq 200 ]; then
  echo "Success! (HTTP 200)"
  echo "Response: $body"
else
  echo "Failed! (HTTP $http_status)"
  echo "Response: $body"
  exit 1
fi
