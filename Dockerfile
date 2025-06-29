# Use official Node.js 20 slim image (lighter and faster)
FROM node:20-bullseye

# Set working directory
WORKDIR /app

# Install minimal Chrome dependencies + Chrome
RUN apt-get update && apt-get install -y --fix-missing \
  wget curl unzip fonts-liberation \
  libnss3 libxss1 libasound2 libatk-bridge2.0-0 libgtk-3-0 \
  gnupg ca-certificates chromium \
  --no-install-recommends && rm -rf /var/lib/apt/lists/*

# Optional: install "tree" for visual debugging inside the container
RUN apt-get update && apt-get install -y tree

# Set environment to skip Chromium download during puppeteer install
ENV PUPPETEER_SKIP_DOWNLOAD=true

# Tell puppeteer where is Chrome at
ENV PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium

# Copy only package.json and package-lock.json first (for better Docker cache)
COPY package.json package-lock.json ./

# Install dependencies (clean, deterministic)
RUN echo "🚀 Running npm install..." && npm install

# Copy the rest of the project
COPY . .

# Print file structure (optional, for debug)
RUN echo "📂 Final project structure:" && tree /app

# Set container start command
RUN chmod +x run.sh
CMD ["bash", "run.sh"]
