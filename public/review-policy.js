(() => {
  function verifiedBookingReviews(reviews) {
    if (!Array.isArray(reviews)) return [];
    return reviews.filter(review => review && typeof review === 'object'
      && review.review_verified === true
      && review.booking_verified === true);
  }

  window.LuxentiaReviewPolicy = Object.freeze({ verifiedBookingReviews });
})();
