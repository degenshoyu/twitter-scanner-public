// src/swagger.js
import swaggerJsdoc from "swagger-jsdoc";
import path from "path";

const swaggerDefinition = {
  openapi: "3.0.0",
  info: {
    title: "ctScreener API beta",
    version: "0.2.0",
    description: "API documentation for ctScreener",
  },
  servers: [
    { url: "http://localhost:3000", description: "Local dev server" },
    { url: "https://api.ctscreener.xyz", description: "Production server" },
  ],
  components: {
    securitySchemes: {
      bearerAuth: {
        type: "http",
        scheme: "bearer",
        bearerFormat: "JWT",
      },
    },
  },
  tags: [
    { name: "Job", description: "Job status and results" },
    { name: "Search", description: "Tweet search tasks" },
    { name: "User", description: "User data and timeline" },
    { name: "Retweeter", description: "Retweeter scanning" },
    { name: "Tweet", description: "Single tweet fetch" },
    { name: "Log", description: "Job log query" },
    { name: "System", description: "System status and health" },
  ],
};

const options = {
  swaggerDefinition,
  apis: [path.resolve("src/routes/*.js")],
};

const swaggerSpec = swaggerJsdoc(options);

export default swaggerSpec;
